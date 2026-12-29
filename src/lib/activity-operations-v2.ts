import { z } from 'zod';

import { riskRef, signupSchema } from './activity-admin';
import { campaignSchema } from './guest-policy';
import { rewardConfig } from './rewards';

export const activityPolicyRule = z.strictObject({
  device: z.int().min(1).max(100_000),
  ip: z.int().min(1).max(100_000),
  verifyAlways: z.boolean(),
});
export type ActivityPolicyRule = z.infer<typeof activityPolicyRule>;
export const activityPolicyPresets = {
  relaxed: { device: 6, ip: 30, verifyAlways: false },
  standard: { device: 3, ip: 10, verifyAlways: false },
  strict: { device: 2, ip: 10, verifyAlways: true },
} satisfies Record<string, ActivityPolicyRule>;
export const activityPolicyPreset = z.enum(['relaxed', 'standard', 'strict']);
const namedPolicy = z.strictObject({
  name: z.string().trim().min(1).max(80),
  rule: activityPolicyRule,
});
export const activityPolicyBinding = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('preset'), preset: activityPolicyPreset }),
  z.strictObject({ mode: z.literal('shared'), id: z.uuid() }),
  z.strictObject({ mode: z.literal('independent'), rule: activityPolicyRule }),
]);
export type ActivityPolicyBinding = z.infer<typeof activityPolicyBinding>;
export const activityPolicyRegistry = z.strictObject({
  policies: z.record(z.uuid(), namedPolicy),
  bindings: z.record(riskRef, activityPolicyBinding),
  options: z
    .record(
      riskRef,
      z.strictObject({
        guestPurchase: z.boolean().optional(),
        memberOnly: z.boolean().optional(),
      })
    )
    .optional(),
});
export type ActivityPolicyRegistry = z.infer<typeof activityPolicyRegistry>;

export function resolveActivityPolicy(
  registry: ActivityPolicyRegistry,
  binding: ActivityPolicyBinding | undefined
) {
  if (!binding) return undefined;
  if (binding.mode === 'independent') return binding.rule;
  if (binding.mode === 'preset') return activityPolicyPresets[binding.preset];
  return registry.policies[binding.id]?.rule;
}

export function decideActivityPolicy(
  rule: ActivityPolicyRule,
  device: number,
  ip: number
) {
  const sharedNetwork = ip >= rule.ip;
  if (device >= rule.device)
    return {
      result: 'block' as const,
      signal: sharedNetwork ? ('both' as const) : ('device' as const),
    };
  if (sharedNetwork || rule.verifyAlways)
    return {
      result: 'verify' as const,
      signal: sharedNetwork ? ('ip' as const) : ('identity' as const),
    };
  return { result: 'allow' as const };
}

export function operatingMode(submit: boolean, purchase: boolean) {
  return submit
    ? purchase
      ? 'anonymous'
      : 'try_first'
    : purchase
      ? 'purchase_only'
      : 'login';
}

export function defaultActivityBinding(
  engine: ActivityProposal['engine'],
  memberOnly?: boolean
): ActivityPolicyBinding {
  return {
    mode: 'preset',
    preset: engine === 'once_claim' && !memberOnly ? 'strict' : 'standard',
  };
}

const identity = { id: z.uuid(), revision: z.int().nonnegative() };
const guarded = { ...identity, binding: activityPolicyBinding.optional() };
export const cleanScope = (values: string[]) => [
  ...new Set(values.map((value) => value.trim()).filter(Boolean)),
];
const trialConfig = campaignSchema.transform((config) => ({
  ...config,
  tools: cleanScope(config.tools),
  models: cleanScope(config.models),
  specs: cleanScope(config.specs),
}));
export const activityProposal = z.discriminatedUnion('engine', [
  z.strictObject({
    ...guarded,
    engine: z.literal('guest_trial'),
    config: trialConfig,
    guestPurchase: z.boolean().optional(),
  }),
  z.strictObject({
    ...guarded,
    engine: z.enum(['daily_checkin', 'once_claim']),
    config: rewardConfig,
    memberOnly: z.boolean().optional(),
  }),
]);
export type ActivityProposal = z.infer<typeof activityProposal>;
export const activityPreflight = z.strictObject({
  proposal: activityProposal,
  simulate: z
    .strictObject({
      device: z.int().nonnegative(),
      ip: z.int().nonnegative(),
      identity: z.enum(['guest', 'unverified', 'verified', 'member']),
      action: z.enum(['submit', 'checkout', 'claim']).optional(),
      at: z.iso.datetime().optional(),
      verifiedChallenge: z.boolean().optional(),
      verifiedGuestEmail: z.boolean().optional(),
      alreadyClaimed: z.boolean().optional(),
      lastClaimAt: z.iso.datetime().optional(),
      ownerUses: z.int().nonnegative().optional(),
      trialDeviceUses: z.int().nonnegative().optional(),
      trialNetworkUses: z.int().nonnegative().optional(),
      activityDailyUses: z.int().nonnegative().optional(),
      activityTotalUses: z.int().nonnegative().optional(),
    })
    .optional(),
});
export type ParticipationSample = NonNullable<
  z.infer<typeof activityPreflight>['simulate']
>;
export const activitySave = activityPreflight.pick({ proposal: true });
export const activityEnable = activitySave.extend({
  confirmation: z.string().regex(/^[a-f0-9]{64}$/),
});
export const activityPolicyCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'),
    ...identity,
    policy: namedPolicy,
  }),
  z.strictObject({ action: z.literal('delete'), ...identity }),
]);
export type ActivityPolicyCommand = z.infer<typeof activityPolicyCommand>;

export const signupProposal = z.strictObject({ settings: signupSchema });
export const signupSave = signupProposal.extend({
  revision: z.int().nonnegative(),
});

export function activityFilterState(state: string) {
  return state === 'enabled' ? 'active' : state;
}

export function selectableTrialTools(
  productTools: readonly { id: string; public: boolean; execution: string }[],
  imageToolIds: readonly string[]
) {
  return [
    ...new Set([
      ...productTools
        .filter(
          (tool) => tool.public && ['ai', 'task'].includes(tool.execution)
        )
        .map((tool) => tool.id),
      ...imageToolIds,
    ]),
  ];
}
