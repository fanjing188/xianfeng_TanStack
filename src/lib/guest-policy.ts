import { z } from 'zod';

const count = z.int().min(1).max(1_000_000_000);
export const policySchema = z
  .object({
    submit: z.boolean(),
    purchase: z.boolean(),
    login: z.boolean(),
    days: count.max(365),
    concurrency: count.max(50),
    paused: z.boolean(),
    budget: count,
    zone: z
      .string()
      .max(80)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }),
    challenge: z.enum(['off', 'first', 'always']),
    siteKey: z.string().max(128),
  })
  .strict();
export const defaults: z.infer<typeof policySchema> = {
  submit: false,
  purchase: false,
  login: true,
  days: 365,
  concurrency: 1,
  paused: true,
  budget: 1,
  zone: 'UTC',
  challenge: 'off',
  siteKey: '',
};
const campaignFields = z
  .object({
    name: z.string().trim().min(1).max(80),
    typeId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(['draft', 'active', 'paused', 'ended']),
    start: z.iso.datetime(),
    end: z.union([z.iso.datetime(), z.literal('')]),
    daily: z.boolean(),
    n: count,
    ip: count,
    tools: z.array(z.string().max(80)).max(100),
    models: z.array(z.string().max(100)).max(100),
    specs: z.array(z.string().max(100)).max(100),
    quantity: count,
    dayCount: count,
    totalCount: count.optional(),
    dayBudget: count,
    budget: count,
    maxCost: count,
    alert: count.max(100),
  })
  .strict();
export const guestActivityTypeDefaults = campaignFields
  .pick({
    n: true,
    ip: true,
    daily: true,
    quantity: true,
    dayCount: true,
    totalCount: true,
    budget: true,
    dayBudget: true,
    maxCost: true,
    alert: true,
  })
  .partial();
export const campaignSchema = campaignFields.refine(
  (c) => !c.end || Date.parse(c.end) > Date.parse(c.start)
);
export type CampaignConfig = z.infer<typeof campaignSchema>;
// Keep the field set used by the legacy guest form separate from its binding.
export type Campaign = Omit<CampaignConfig, 'typeId'>;
export type Policy = z.infer<typeof policySchema>;
export type GuestInfo = {
  submit: boolean;
  purchase: boolean;
  login: boolean;
  active: boolean;
  verified: boolean;
  recoverable: boolean;
  siteKey: string;
  challenge: Policy['challenge'];
};

export function guestCenterAvailable(info: GuestInfo | undefined) {
  return !!(info && (info.active || info.purchase || info.recoverable));
}

export const guestDraftRef = z.strictObject({
  id: z.uuid(),
  revision: z.coerce.number().int().positive(),
});

export function guestCheckoutAllowed(
  purchase: boolean,
  verifiedEmail: boolean
) {
  return purchase && verifiedEmail;
}
