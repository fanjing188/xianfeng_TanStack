import { createHash } from 'node:crypto';
import { capabilities } from '@/product/capabilities';
import {
  available,
  dayKey,
  guestNeedsChallenge,
  trialOpen,
  trialUsesRemaining,
} from '@/server/guest/activity';
import { activityChallengeOutcome } from '@/server/guest/activity-risk';
import { policy, trustedHeader } from '@/server/guest/shared';
import { hasTurnstileSecret } from '@/server/guest/turnstile';
import { eq, sql } from 'drizzle-orm';

import {
  activityRiskPolicy,
  ensureActivityRiskRow,
  planActivityPolicyRegistry,
  policyGuard,
  readActivityPolicyRegistry,
} from '@/core/activity-risk-policy';
import { getEmailProvider } from '@/core/auth';
import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import { row } from '@/core/guest-ledger';
import {
  promotionBudget,
  promotionCampaign,
  rewardCampaign,
  rewardDailyUsage,
  riskRule,
} from '@/config/db/schema';
import {
  getAllConfigs,
  readSignupSettings,
  saveConfigs,
} from '@/modules/config/service';
import {
  rewardClaimHasBudget,
  rewardClaimOpen,
  windowFor,
} from '@/modules/rewards/policy';
import { change, create } from '@/modules/rewards/service';
import { riskDecision } from '@/lib/activity-admin';
import {
  activityEnable,
  activityPolicyCommand,
  activityPreflight,
  activitySave,
  decideActivityPolicy,
  defaultActivityBinding,
  resolveActivityPolicy,
  signupProposal,
  signupSave,
  type ActivityProposal,
  type ParticipationSample,
} from '@/lib/activity-operations-v2';
import { guestCheckoutAllowed } from '@/lib/guest-policy';
import { respData, respErr } from '@/lib/resp';

import { canOperate } from '../auth';
import type { AdminActor, AdminHandlerContext } from '../types';
import { saveGuestCampaign } from './guest';

function readable(actor: AdminActor, guest: boolean) {
  return guest
    ? capabilities.auth && canOperate(actor, 'admin.guest.read')
    : capabilities.credits && canOperate(actor, 'admin.rewards.read');
}
function writable(actor: AdminActor, guest: boolean, update: boolean) {
  return (
    readable(actor, guest) &&
    canOperate(
      actor,
      guest
        ? 'admin.promotions.write'
        : update
          ? 'admin.rewards.update'
          : 'admin.rewards.create'
    )
  );
}

export function activityV2Access(
  actor: AdminActor,
  proposal: ActivityProposal,
  action: 'read' | 'save' | 'enable'
) {
  const guest = proposal.engine === 'guest_trial';
  return (
    canOperate(actor, 'admin.activities.read') &&
    readable(actor, guest) &&
    (action === 'read' || writable(actor, guest, proposal.revision > 0)) &&
    (action !== 'enable' ||
      canOperate(
        actor,
        guest ? 'admin.promotions.publish' : 'admin.rewards.publish'
      )) &&
    (!proposal.binding ||
      canOperate(
        actor,
        action === 'read'
          ? 'admin.activity-risk.read'
          : 'admin.activity-risk.write'
      ))
  );
}

export function activityPolicyAccess(actor: AdminActor, refs: string[]) {
  return refs.every((ref) => writable(actor, ref.startsWith('guest:'), true));
}

async function evaluate(proposal: ActivityProposal) {
  const guest = proposal.engine === 'guest_trial';
  const ref = `${guest ? 'guest' : 'reward'}:${proposal.id}`;
  const [site, legacy, { revision, registry }, existing, siteBudget, total] =
    await Promise.all([
      policy(),
      activityRiskPolicy(),
      readActivityPolicyRegistry(),
      guest
        ? row(promotionCampaign, proposal.id)
        : row(rewardCampaign, proposal.id),
      guest ? row(promotionBudget, 'site') : undefined,
      guest ? row(promotionBudget, proposal.id) : undefined,
    ]);
  const revisionMatches = proposal.revision === (existing?.revision ?? 0);
  const prior = guest && existing ? JSON.parse(existing.data) : undefined;
  const status: string = existing
    ? guest
      ? prior.status
      : existing.status
    : 'draft';
  const config = proposal.config;
  const priorBinding = registry.bindings[ref];
  const oldOptions = registry.options?.[ref] ?? {};
  const inheritedCheckout =
    guest && !!existing && oldOptions.guestPurchase === undefined;
  const followSite = inheritedCheckout && proposal.guestPurchase === undefined;
  const options = guest
    ? {
        guestPurchase:
          proposal.guestPurchase ??
          oldOptions.guestPurchase ??
          Boolean(existing),
      }
    : { memberOnly: proposal.memberOnly ?? oldOptions.memberOnly ?? false };
  const binding =
    proposal.binding ??
    priorBinding ??
    (existing
      ? undefined
      : defaultActivityBinding(proposal.engine, options.memberOnly));
  const rule = resolveActivityPolicy(registry, binding);
  const blockers: string[] = [];
  const warnings: string[] = [];
  const used = (entry: { spent: number; held: number } | undefined) =>
    (entry?.spent ?? 0) + (entry?.held ?? 0);
  const remaining = Math.max(0, site.budget - used(siteBudget));
  const verification = !!site.siteKey.trim() && hasTurnstileSecret();
  const now = Date.now();
  if (!revisionMatches) blockers.push('activity_changed');
  if (status === 'ended' || (config.end && Date.parse(config.end) <= now))
    blockers.push('ended');
  if (binding && !rule) blockers.push('policy_missing');
  if (binding && !priorBinding && legacy.enabled && legacy.refs.includes(ref))
    warnings.push('legacy_transition');
  const legacyRisk = legacy.enabled && legacy.refs.includes(ref);
  // Every free trial needs a network identity, even without a risk policy.
  if ((guest || binding || legacyRisk) && !trustedHeader())
    blockers.push('network_unavailable');
  if (!verification && (binding || (legacyRisk && legacy.action === 'verify')))
    blockers.push('verification_unavailable');
  if (options.memberOnly && !capabilities.billing)
    blockers.push('membership_unavailable');
  let ceiling = 0;
  if (proposal.engine === 'guest_trial') {
    const { config: c } = proposal;
    const today = await row(
      promotionBudget,
      `${proposal.id}:${dayKey(site.zone)}`
    );
    ceiling = Math.max(
      0,
      Math.min(remaining, c.budget - used(total), c.dayBudget - used(today))
    );
    if (!site.submit) blockers.push('submit_disabled');
    if (site.paused) blockers.push('site_paused');
    // Keeping an inherited checkout preference cannot open site-wide purchases.
    if (options.guestPurchase && (!followSite || site.purchase)) {
      if (!site.purchase || !capabilities.billing)
        blockers.push('purchase_disabled');
      else if (!getEmailProvider(await getAllConfigs()))
        blockers.push('checkout_email_unavailable');
    }
    // Only legacy trials already open to all tools can keep their original scope.
    if (!c.tools.length && (!prior || prior.tools?.length || priorBinding))
      blockers.push('tool_required');
    if (c.dayBudget > c.budget || ceiling < c.maxCost)
      blockers.push('budget_insufficient');
    if (
      site.challenge !== 'off' &&
      !verification &&
      !blockers.includes('verification_unavailable')
    )
      blockers.push('verification_unavailable');
    if (remaining < c.budget && ceiling >= c.maxCost)
      warnings.push('site_cap_lower');
    if (
      (await available()).some(
        (item) =>
          item.id !== proposal.id &&
          item.status === 'active' &&
          (!c.end || Date.parse(item.start) < Date.parse(c.end)) &&
          (!item.end || Date.parse(c.start) < Date.parse(item.end)) &&
          (!c.tools.length ||
            !item.tools.length ||
            c.tools.some((tool) => item.tools.includes(tool)))
      )
    )
      warnings.push('guest_overlap');
  } else {
    const c = proposal.config;
    const issued = existing?.issued ?? 0;
    const daily = await row(
      rewardDailyUsage,
      `${proposal.id}:${windowFor(c, now).day}`
    );
    ceiling = Math.max(
      0,
      Math.min(c.totalCap - issued, c.dailyCap - (daily?.issued ?? 0))
    );
    if ((c.kind === 'daily') !== (proposal.engine === 'daily_checkin'))
      blockers.push('unsupported_engine');
    if (c.dailyCap > c.totalCap || ceiling < c.amount)
      blockers.push('budget_insufficient');
    if (
      (
        await db()
          .select()
          .from(rewardCampaign)
          .where(eq(rewardCampaign.status, 'active'))
      ).some((item: typeof rewardCampaign.$inferSelect) => {
        if (item.id === proposal.id) return false;
        const other = JSON.parse(item.config);
        return (
          other.kind === c.kind &&
          (!c.end || Date.parse(other.start) < Date.parse(c.end)) &&
          (!other.end || Date.parse(c.start) < Date.parse(other.end))
        );
      })
    )
      warnings.push('reward_overlap');
  }
  const confirmation = createHash('sha256')
    .update(
      JSON.stringify([
        proposal,
        site.revision,
        legacy.revision,
        revision,
        status,
        blockers,
        warnings,
      ])
    )
    .digest('hex');
  return {
    guest,
    site,
    config,
    ref,
    rule,
    binding,
    options,
    followSite,
    inheritedCheckout,
    registry,
    revision,
    status,
    blockers,
    warnings,
    ceiling,
    siteBudgetLow:
      proposal.engine === 'guest_trial' && remaining < proposal.config.maxCost,
    confirmation,
    revisionMatches,
    currentRevision: existing?.revision ?? 0,
    issued: guest ? 0 : (existing?.issued ?? 0),
    effectiveStatus:
      status === 'active'
        ? config.end && Date.parse(config.end) <= now
          ? 'ended'
          : Date.parse(config.start) > now
            ? 'scheduled'
            : blockers.length
              ? 'restricted'
              : 'active'
        : status,
    legacy,
    verification,
  };
}

export async function preflight({ request, actor }: AdminHandlerContext) {
  const { proposal, simulate } = activityPreflight.parse(await request.json());
  if (
    !activityV2Access(actor, proposal, 'read') ||
    (simulate && !canOperate(actor, 'admin.activity-risk.read'))
  )
    return respErr('Forbidden', { status: 403 });
  const result = await evaluate(proposal);
  const { policy: effectivePolicy, ...report } = view(result, actor);
  const simulation = simulate
    ? await simulateParticipation(proposal, result, simulate)
    : undefined;
  const duration = Math.ceil(
    (Date.parse(proposal.config.end) - Date.parse(proposal.config.start)) /
      86_400_000
  );
  const suggestion =
    proposal.engine === 'guest_trial' &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration * proposal.config.dayBudget <= 1_000_000_000
      ? {
          kind: 'derived',
          days: duration,
          cumulativeBudget: duration * proposal.config.dayBudget,
        }
      : undefined;
  return respData(
    { ...report, policy: effectivePolicy, simulation, suggestion },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

async function simulateParticipation(
  proposal: ActivityProposal,
  checked: Awaited<ReturnType<typeof evaluate>>,
  sample: ParticipationSample
) {
  const guest = proposal.engine === 'guest_trial';
  const action = sample.action ?? (guest ? 'submit' : 'claim');
  const at = sample.at ? Date.parse(sample.at) : Date.now();
  // A draft is evaluated as configured for launch. Explicit pauses and ended rows still apply.
  const status = checked.status === 'draft' ? 'active' : checked.status;
  if (checked.blockers.includes('activity_changed'))
    return { result: 'unavailable', reason: 'activity_changed' };
  if (guest) {
    const config = {
      ...proposal.config,
      status: status as typeof proposal.config.status,
    };
    if (action === 'claim')
      return { result: 'block', reason: 'unsupported_action' };
    if (action === 'checkout') {
      // Signed-in checkout is independent of the trial. This evaluates eligibility, never a product purchase.
      if (sample.identity !== 'guest') return { result: 'allow' };
      const offersCheckout = checked.options.guestPurchase;
      if (!capabilities.billing || !offersCheckout || !checked.site.purchase)
        return { result: 'block', reason: 'purchase_disabled' };
      if (!trialOpen(config, at)) return { result: 'block', reason: 'closed' };
      if (!trustedHeader())
        return { result: 'unavailable', reason: 'network_unavailable' };
      if (
        !guestCheckoutAllowed(
          checked.site.purchase,
          sample.verifiedGuestEmail ?? false
        )
      ) {
        return checked.blockers.includes('checkout_email_unavailable')
          ? { result: 'unavailable', reason: 'checkout_email_unavailable' }
          : { result: 'verify', reason: 'checkout_email_required' };
      }
      return { result: 'allow' };
    }
    if (sample.identity !== 'guest')
      return { result: 'block', reason: 'identity' };
    if (!checked.site.submit)
      return { result: 'block', reason: 'submit_disabled' };
    if (checked.site.paused)
      return { result: 'unavailable', reason: 'site_paused' };
    if (!trialOpen(config, at)) return { result: 'block', reason: 'closed' };
    if (!trustedHeader())
      return { result: 'unavailable', reason: 'network_unavailable' };
    if (checked.blockers.includes('tool_required'))
      return { result: 'unavailable', reason: 'tool_required' };
    if (
      trialUsesRemaining(config, [
        sample.ownerUses ?? 0,
        sample.trialDeviceUses ?? 0,
        sample.trialNetworkUses ?? 0,
        sample.activityDailyUses ?? 0,
        sample.activityTotalUses ?? 0,
      ]) < 1
    )
      return { result: 'block', reason: 'trial_exhausted' };
    const [site, total, today] = await Promise.all(
      [
        'site',
        proposal.id,
        `${proposal.id}:${dayKey(checked.site.zone, new Date(at))}`,
      ].map((id) => row(promotionBudget, id))
    );
    const consumed = (entry: { held: number; spent: number } | undefined) =>
      (entry?.held ?? 0) + (entry?.spent ?? 0);
    if (
      Math.min(
        checked.site.budget - consumed(site),
        config.budget - consumed(total),
        config.dayBudget - consumed(today)
      ) < config.maxCost
    )
      return { result: 'block', reason: 'budget_insufficient' };
  } else {
    if (action !== 'claim' || checked.blockers.includes('unsupported_engine'))
      return { result: 'block', reason: 'unsupported_action' };
    if (sample.identity !== 'verified' && sample.identity !== 'member')
      return { result: 'block', reason: 'identity' };
    // The normal claim route returns the existing receipt before checking the window or spending again.
    const prior = sample.lastClaimAt
      ? Date.parse(sample.lastClaimAt)
      : undefined;
    const samePeriod =
      prior !== undefined &&
      prior <= at &&
      windowFor(proposal.config, prior).period ===
        windowFor(proposal.config, at).period;
    if (sample.alreadyClaimed || samePeriod)
      return { result: 'repeated', reason: 'already_claimed' };
    if (!rewardClaimOpen(proposal.config, status, at))
      return { result: 'block', reason: 'closed' };
    if (
      checked.options.memberOnly &&
      (!capabilities.billing || sample.identity !== 'member')
    )
      return { result: 'block', reason: 'identity' };
    const today = await row(
      rewardDailyUsage,
      `${proposal.id}:${windowFor(proposal.config, at).day}`
    );
    if (
      !rewardClaimHasBudget(proposal.config, checked.issued, today?.issued ?? 0)
    )
      return { result: 'block', reason: 'budget_insufficient' };
  }
  if (checked.blockers.includes('policy_missing'))
    return { result: 'unavailable', reason: 'policy_missing' };
  if (checked.blockers.includes('network_unavailable'))
    return { result: 'unavailable', reason: 'network_unavailable' };
  const verdict = checked.rule
    ? decideActivityPolicy(checked.rule, sample.device, sample.ip)
    : riskDecision(checked.legacy, checked.ref, true, sample.device, sample.ip);
  const base =
    guest &&
    guestNeedsChallenge(
      checked.site.challenge,
      sample.trialDeviceUses ?? 0,
      sample.trialNetworkUses ?? 0
    );
  const result = activityChallengeOutcome(
    verdict.result,
    base,
    checked.verification,
    !!checked.rule
  );
  if (result === 'unavailable')
    return { result, reason: 'verification_unavailable' };
  if (result === 'verify' && sample.verifiedChallenge)
    return checked.verification
      ? { result: 'allow', reason: 'verified' }
      : { result: 'unavailable', reason: 'verification_unavailable' };
  return {
    result,
    signal: 'signal' in verdict ? verdict.signal : undefined,
    ...(base && verdict.result !== 'verify' && result === 'verify'
      ? { reason: 'site_challenge' }
      : {}),
  };
}

function view(result: Awaited<ReturnType<typeof evaluate>>, actor: AdminActor) {
  return {
    config: result.config,
    options: result.options,
    ...(result.inheritedCheckout
      ? {
          siteCheckoutForLegacyTrial:
            result.site.purchase && capabilities.billing,
        }
      : {}),
    status: result.status,
    effectiveStatus: result.effectiveStatus,
    currentRevision: result.currentRevision,
    blockers: result.blockers,
    warnings: result.warnings,
    ceiling: result.ceiling,
    ...(result.siteBudgetLow ? { siteBudgetLow: true } : {}),
    confirmation: result.confirmation,
    ...(canOperate(actor, 'admin.activity-risk.read')
      ? { policy: result.rule, binding: result.binding }
      : {}),
  };
}

export function write(enable: boolean) {
  return async ({ request, actor }: AdminHandlerContext) => {
    const input = (enable ? activityEnable : activitySave).parse(
      await request.json()
    );
    const { proposal } = input;
    if (!activityV2Access(actor, proposal, enable ? 'enable' : 'save'))
      return respErr('Forbidden', { status: 403 });
    const result = await evaluate(proposal);
    if (!result.revisionMatches)
      return respErr('activity_changed', { status: 409 });
    if (
      result.blockers.includes('unsupported_engine') ||
      result.blockers.includes('policy_missing')
    )
      return respErr('activity_configuration_invalid', { status: 409 });
    // A live activity uses the same confirmation as a new launch or a resume.
    if (!enable && !['draft', 'paused'].includes(result.status))
      return respErr('activity_confirmation_required', { status: 409 });
    if (
      enable &&
      (!('confirmation' in input) ||
        input.confirmation !== result.confirmation ||
        result.blockers.length)
    )
      return respErr('activity_confirmation_changed', { status: 409 });
    if ((await readActivityPolicyRegistry(true)).revision !== result.revision)
      return respErr('activity_policy_conflict', { status: 409 });
    const next = {
      ...result.registry,
      bindings: { ...result.registry.bindings },
      options: {
        ...result.registry.options,
        // Keep the V2 marker for guardLegacyActivityWrite without opting in to checkout.
        [result.ref]: result.followSite ? {} : result.options,
      },
    };
    if (result.binding) next.bindings[result.ref] = result.binding;
    const plan = planActivityPolicyRegistry(result.revision, next);
    const status = enable
      ? 'active'
      : result.status === 'paused'
        ? 'paused'
        : 'draft';
    const stateGuard = guard({
      table: riskRule,
      where: eq(riskRule.id, 'site'),
      column: 'revision',
      require: eq(riskRule.revision, result.site.revision),
      message: 'activity_confirmation_changed',
    });
    const checks: ReturnType<typeof guard>[] = [];
    if (enable) {
      await ensureActivityRiskRow();
      checks.push(policyGuard(result.legacy.revision), stateGuard);
    }
    if (enable && proposal.engine === 'guest_trial') {
      const c = proposal.config;
      for (const [id, cap] of [
        ['site', result.site.budget],
        [proposal.id, c.budget],
        [`${proposal.id}:${dayKey(result.site.zone)}`, c.dayBudget],
      ] as const) {
        checks.push(
          guard({
            table: promotionBudget,
            where: eq(promotionBudget.id, id),
            column: 'held',
            require: sql`${promotionBudget.held} + ${promotionBudget.spent} <= ${cap - c.maxCost}`,
            message: 'activity_confirmation_changed',
          })
        );
      }
    }
    const extra = (q: Parameters<typeof plan>[0]) => [...checks, ...plan(q)];
    try {
      if (proposal.engine === 'guest_trial') {
        const response = await saveGuestCampaign(
          {
            ...proposal.config,
            id: proposal.id,
            revision: proposal.revision,
            status,
          },
          extra
        );
        const body = await response.clone().json();
        if (body.code !== 0) return response;
      } else if (proposal.revision === 0) {
        await create(
          proposal.config,
          proposal.id,
          enable ? 'active' : 'draft',
          extra
        );
      } else {
        await change(
          proposal.id,
          proposal.revision,
          enable ? 'apply' : 'update',
          proposal.config,
          extra
        );
      }
    } catch (error) {
      if (
        error instanceof AtomicGuardError ||
        (error instanceof Error &&
          /^(missing|reward_|activity_)/.test(error.message))
      )
        return respErr(
          error instanceof Error ? error.message : 'activity_changed',
          { status: 409 }
        );
      if (
        proposal.revision === 0 &&
        (await row(
          result.guest ? promotionCampaign : rewardCampaign,
          proposal.id
        ))
      )
        return respErr('activity_changed', { status: 409 });
      throw error;
    }
    const readback = await evaluate({
      ...proposal,
      revision: proposal.revision + 1,
      binding: undefined,
    });
    return respData({
      ...view(readback, actor),
      id: proposal.id,
      revision: proposal.revision + 1,
    });
  };
}

export async function policyWrite({ request, actor }: AdminHandlerContext) {
  const command = activityPolicyCommand.parse(await request.json());
  const { registry, revision } = await readActivityPolicyRegistry();
  if (revision !== command.revision)
    return respErr('activity_policy_conflict', { status: 409 });
  const refs = Object.entries(registry.bindings)
    .filter(
      ([, binding]) => binding.mode === 'shared' && binding.id === command.id
    )
    .map(([ref]) => ref);
  if (!activityPolicyAccess(actor, refs))
    return respErr('Forbidden', { status: 403 });
  const policies = { ...registry.policies };
  if (command.action === 'delete') {
    if (refs.length) return respErr('activity_policy_in_use', { status: 409 });
    delete policies[command.id];
  } else policies[command.id] = command.policy;
  if ((await readActivityPolicyRegistry(true)).revision !== revision)
    return respErr('activity_policy_conflict', { status: 409 });
  try {
    await atomic(
      planActivityPolicyRegistry(revision, { ...registry, policies })
    );
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr('activity_policy_conflict', { status: 409 });
    throw error;
  }
  return respData({ id: command.id, revision: revision + 1 });
}

const privateResponse = { headers: { 'Cache-Control': 'private, no-store' } };
export async function signupRead() {
  return respData(await readSignupSettings(), privateResponse);
}
export async function signupPreflight({ request }: AdminHandlerContext) {
  const { settings } = signupProposal.parse(await request.json());
  const before = await readSignupSettings();
  return respData(
    { revision: before.revision, before: before.settings, after: settings },
    privateResponse
  );
}
export async function signupWrite({ request, actor }: AdminHandlerContext) {
  if (!canOperate(actor, 'admin.settings.read'))
    return respErr('Forbidden', { status: 403 });
  const { settings, revision } = signupSave.parse(await request.json());
  try {
    await saveConfigs(settings, { signupRevision: revision });
  } catch (error) {
    if (error instanceof AtomicGuardError)
      return respErr(error.message, { status: 409 });
    throw error;
  }
  return signupRead();
}
