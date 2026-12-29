import { z } from 'zod';

import type {
  ActivityPolicyRegistry,
  ActivityProposal,
} from './activity-operations-v2';
import type { Reward } from './rewards';

// A cross-field refinement can have an empty Zod path. Give operators the
// field that needs attention without relaxing the server's validation.
export function activityInputIssue(proposal: ActivityProposal) {
  const c = proposal.config;
  if (!Number.isFinite(Date.parse(c.start))) return 'startRequired';
  if (!c.end && proposal.engine === 'once_claim') return 'endRequired';
  if (c.end && !(Date.parse(c.end) > Date.parse(c.start)))
    return 'endAfterStart';
  if (proposal.engine !== 'guest_trial') {
    const reward = proposal.config;
    if (
      reward.expiry === 'fixed' &&
      (!reward.end || !(Date.parse(reward.until) >= Date.parse(reward.end)))
    )
      return 'invalidExpiry';
    if (reward.dailyCap < reward.amount) return 'dailyBelowReward';
    if (reward.totalCap < reward.amount) return 'totalBelowReward';
  }
}

const siteIssues = new Set([
  'submit_disabled',
  'site_paused',
  'purchase_disabled',
  'checkout_email_unavailable',
  'verification_unavailable',
  'network_unavailable',
]);

// Only explain blockers returned by preflight. Site and activity budgets
// can both be insufficient, even though they share a server reason code.
export function activityBlockers(
  proposal: ActivityProposal,
  blockers: readonly string[],
  siteBudgetLow = false
) {
  const site: string[] = [];
  const activity: string[] = [];
  for (const reason of blockers) {
    if (siteIssues.has(reason)) site.push(reason);
    else if (reason !== 'budget_insufficient') activity.push(reason);
    else if (proposal.engine === 'guest_trial') {
      const { dayBudget, budget, maxCost } = proposal.config;
      if (siteBudgetLow) site.push('siteBudgetLow');
      if (dayBudget > budget) activity.push('dailyExceedsTotal');
      if (Math.min(dayBudget, budget) < maxCost)
        activity.push('trialBudgetLow');
      else if (!siteBudgetLow && dayBudget <= budget) activity.push(reason);
    } else {
      activity.push(
        proposal.config.dailyCap > proposal.config.totalCap
          ? 'dailyExceedsTotal'
          : reason
      );
    }
  }
  return { site, activity };
}

export const signupKeys = [
  'initial_credits_enabled',
  'initial_credits_amount',
  'initial_credits_valid_days',
  'initial_credits_description',
  'initial_credits_start',
  'initial_credits_end',
] as const;
export function signupValues(c: Record<string, string>) {
  return {
    initial_credits_enabled: c.initial_credits_enabled ?? 'false',
    initial_credits_amount: c.initial_credits_amount || '0',
    initial_credits_valid_days: c.initial_credits_valid_days || '0',
    initial_credits_description: c.initial_credits_description ?? '',
    initial_credits_start: c.initial_credits_start ?? '',
    initial_credits_end: c.initial_credits_end ?? '',
  };
}
// Configuration reads can omit an unset switch or return an empty string.
export function signupFormValues(config: Record<string, string>) {
  const values = signupValues(config);
  return {
    ...values,
    initial_credits_enabled: values.initial_credits_enabled || 'false',
  };
}

export function sameSignupSettings(
  a: Record<string, string>,
  b: Record<string, string>
) {
  const left = signupFormValues(a);
  const right = signupFormValues(b);
  return signupKeys.every((key) => left[key] === right[key]);
}

const number = z
  .string()
  .regex(/^\d+$/)
  .refine((v) => Number(v) <= 2147483647);

const utc = z.iso.datetime().refine((value) => !/\.\d{4,}Z$/.test(value));

function signupWindow(start: string, end: string) {
  if (start === '' && end === '') return [-Infinity, Infinity] as const;
  if (!utc.safeParse(start).success || !utc.safeParse(end).success) return null;
  const from = Date.parse(start);
  const until = Date.parse(end);
  return from < until ? ([from, until] as const) : null;
}

export const signupSchema = z
  .object({
    initial_credits_enabled: z.enum(['true', 'false']),
    initial_credits_amount: number,
    initial_credits_valid_days: number.refine((v) => Number(v) <= 365000),
    initial_credits_description: z.string(),
    initial_credits_start: z.string(),
    initial_credits_end: z.string(),
  })
  .refine(
    (v) =>
      v.initial_credits_enabled === 'false' ||
      Number(v.initial_credits_amount) > 0
  )
  .refine(
    (v) =>
      signupWindow(v.initial_credits_start, v.initial_credits_end) !== null,
    { path: ['initial_credits_end'] }
  );

export function signupActive(
  config: Record<string, string>,
  now = Date.now()
): boolean {
  if (config.initial_credits_enabled !== 'true') return false;
  const amount = config.initial_credits_amount;
  if (!number.safeParse(amount).success || Number(amount) <= 0) return false;
  const window = signupWindow(
    config.initial_credits_start ?? '',
    config.initial_credits_end ?? ''
  );
  return window !== null && window[0] <= now && now < window[1];
}

export function campaignStatus(
  c: { status: string; start: string; end: string },
  now: number,
  total: boolean,
  daily: boolean
) {
  if (c.status === 'draft') return 'draft';
  if (c.status === 'ended' || Date.parse(c.end) <= now) return 'ended';
  if (c.status === 'paused') return 'paused';
  if (Date.parse(c.start) > now) return 'scheduled';
  return total ? 'cap' : daily ? 'day' : 'active';
}

export function hasCurrentTrial(
  campaigns: { status: string; start: string; end: string }[],
  now = Date.now()
) {
  return campaigns.some(
    (c) =>
      c.status === 'active' &&
      Date.parse(c.start) <= now &&
      (!c.end || now < Date.parse(c.end))
  );
}

export function rewardState(item: Reward, now: number) {
  return campaignStatus(
    item,
    now,
    item.totalCap - item.issued < item.amount,
    item.dailyCap - item.today < item.amount
  );
}

export const riskRef = z.string().refine((value) => {
  const [kind, id, extra] = value.split(':');
  return (
    extra === undefined &&
    ['guest', 'reward'].includes(kind) &&
    z.uuid().safeParse(id).success
  );
});
const threshold = z.int().min(1).max(100_000);
export const riskConfig = z
  .object({
    enabled: z.boolean(),
    device: threshold,
    ip: threshold,
    action: z.enum(['verify', 'block']),
    refs: z
      .array(riskRef)
      .max(50)
      .refine((refs) => new Set(refs).size === refs.length),
  })
  .strict();
export type RiskConfig = z.infer<typeof riskConfig>;
export const riskDefaults: RiskConfig = {
  enabled: false,
  device: 3,
  ip: 10,
  action: 'verify',
  refs: [],
};
export const riskWrite = riskConfig.extend({
  revision: z.int().nonnegative().max(2_147_483_646),
});
export type RiskPolicy = z.infer<typeof riskWrite>;
export type RiskSignal = 'device' | 'ip' | 'both' | 'identity';
export function riskDecision(
  config: RiskConfig,
  ref: string,
  active: boolean,
  device: number,
  ip: number
): {
  result: 'inactive' | 'unlinked' | 'disabled' | 'allow' | 'verify' | 'block';
  signal?: RiskSignal;
} {
  if (!active) return { result: 'inactive' };
  if (!config.refs.includes(ref)) return { result: 'unlinked' };
  if (!config.enabled) return { result: 'disabled' };
  const d = device >= config.device,
    n = ip >= config.ip;
  return d || n
    ? { result: config.action, signal: d && n ? 'both' : d ? 'device' : 'ip' }
    : { result: 'allow' };
}

export function beijingDay(now = Date.now()) {
  return new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function activityWeek(now = Date.now()) {
  const day = 86_400_000,
    offset = 28_800_000;
  const midnight = Math.floor((now + offset) / day) * day - offset;
  return Array.from({ length: 7 }, (_, i) => {
    const start = midnight - (6 - i) * day;
    return {
      day: beijingDay(start),
      start: new Date(start).toISOString(),
      end: new Date(start + day).toISOString(),
    };
  });
}

export const riskSimulation = z
  .object({
    ref: riskRef,
    device: z.coerce.number().int().min(0).max(2_147_483_647),
    ip: z.coerce.number().int().min(0).max(2_147_483_647),
  })
  .strict();

export const riskEventFilters = z.strictObject({
  ref: riskRef.optional(),
  from: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
  signal: z.enum(['device', 'ip', 'both', 'identity']).optional(),
  outcome: z
    .enum(['blocked', 'required', 'rejected', 'unavailable', 'verified'])
    .optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
});
export type RiskActivity = {
  ref: string;
  typeId: string;
  kind: 'guest' | 'daily' | 'once';
  en: string;
  zh: string;
  status: string;
  archived: boolean;
};

export type RiskReport = {
  registry?: ActivityPolicyRegistry;
  registryRevision?: number;
  policy: RiskPolicy;
  applicable: RiskActivity[];
  ready: {
    network: boolean;
    verification: boolean;
    siteKey: boolean;
    turnstileSecret: boolean;
  };
  events: {
    id: string;
    ref: string;
    signal: RiskSignal;
    outcome: string;
    subject: string | null;
    created: string;
  }[];
};

const hasHan = /\p{Script=Han}/u;
const hasLatin = /[A-Za-z]/;

function isZhLocale(locale: string) {
  return locale.toLowerCase().startsWith('zh');
}

export function localizeBilingualText(
  text: string | null | undefined,
  locale: string
): string {
  const trimmed = text?.trim() ?? '';
  if (!trimmed || !trimmed.includes(' / ')) return trimmed;
  const segments = trimmed.split(' / ').map((segment) => segment.trim());
  if (segments.length < 2 || segments.some((segment) => !segment)) {
    return trimmed;
  }
  const zh = isZhLocale(locale);
  const firstHan = segments.findIndex((segment) => hasHan.test(segment));
  if (firstHan > 0) {
    const enPart = segments.slice(0, firstHan).join(' / ');
    const zhPart = segments.slice(firstHan).join(' / ');
    if (hasLatin.test(enPart) && !hasHan.test(enPart) && hasHan.test(zhPart)) {
      return zh ? zhPart : enPart;
    }
  }
  if (firstHan === 0) {
    const firstEnOnly = segments.findIndex(
      (segment, index) =>
        index > 0 && hasLatin.test(segment) && !hasHan.test(segment)
    );
    if (firstEnOnly > 0) {
      const zhPart = segments.slice(0, firstEnOnly).join(' / ');
      const enPart = segments.slice(firstEnOnly).join(' / ');
      if (
        hasHan.test(zhPart) &&
        hasLatin.test(enPart) &&
        !hasHan.test(enPart)
      ) {
        return zh ? zhPart : enPart;
      }
    }
  }
  return trimmed;
}

// A reward receipt stores a single "en / zh" snapshot. Single-language
// sites can supply the same title twice, including titles with a slash.
export function localizedRewardTitle(
  snapshot: string | null | undefined,
  locale: string
) {
  const title = snapshot?.trim() ?? '';
  const repeated = /^(.+) \/ \1$/u.exec(title);
  return localizeBilingualText(repeated?.[1] ?? title, locale);
}

export function localizedActivityName(
  locale: string,
  en: string | undefined,
  zh: string | undefined
): string {
  const [preferred, fallback] = isZhLocale(locale) ? [zh, en] : [en, zh];
  const raw = preferred?.trim() || fallback?.trim() || '';
  return localizeBilingualText(raw, locale);
}
