import { z } from 'zod';

import {
  activityEngines,
  type ActivityEngineDefinition,
  type ActivityEngineKey,
} from '@/config/activity-engines';

import { guestActivityTypeDefaults } from './guest-policy';
import { packActivityTypeDefaults } from './pack-promo';
import { rewardActivityTypeDefaults } from './rewards';

export const builtinActivityTypeId = (engine: ActivityEngineKey) =>
  `builtin:${engine}` as const;

const status = z.enum(['active', 'disabled']);
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      (value) => !/[<>\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(value),
      'Expected plain text'
    );
const fields = z.strictObject({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_-]{1,47}$/),
  nameZh: plainText(60).refine(Boolean, 'Required'),
  nameEn: plainText(60).refine(Boolean, 'Required'),
  descriptionZh: plainText(300),
  descriptionEn: plainText(300),
  status,
  defaultRiskLink: z.boolean(),
});
const createFields = fields.extend({
  status: status.default('active'),
});
const rewardDefaults = rewardActivityTypeDefaults.safeExtend({
  descriptionEn: plainText(600).optional(),
  descriptionZh: plainText(600).optional(),
});

const createSchema = z.discriminatedUnion('engine', [
  createFields.extend({
    engine: z.literal('guest_trial'),
    defaults: guestActivityTypeDefaults.optional(),
  }),
  createFields.extend({
    engine: z.literal('daily_checkin'),
    defaults: rewardDefaults.optional(),
  }),
  createFields.extend({
    engine: z.literal('once_claim'),
    defaults: rewardDefaults.optional(),
  }),
  createFields.extend({
    engine: z.literal('pack_bonus'),
    defaults: packActivityTypeDefaults.optional(),
  }),
]);

export type ActivityTypeCreate = z.infer<typeof createSchema>;
const updateSchema = fields.partial().extend({
  defaults: z
    .union([
      guestActivityTypeDefaults,
      rewardDefaults,
      packActivityTypeDefaults,
    ])
    .optional(),
});

const id = z.uuid();
const revision = z.int().nonnegative().max(2_147_483_646);
export const activityTypeCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), revision, type: createSchema }),
  z.strictObject({
    action: z.literal('update'),
    revision,
    id,
    type: updateSchema,
  }),
  z.strictObject({ action: z.literal('set_status'), revision, id, status }),
  z.strictObject({ action: z.literal('delete'), revision, id }),
]);
export type ActivityTypeCommand = z.infer<typeof activityTypeCommandSchema>;

const timestamp = z.strictObject({
  id,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export const customActivityTypeSchema = z.discriminatedUnion('engine', [
  fields.extend({
    engine: z.literal('guest_trial'),
    defaults: guestActivityTypeDefaults.optional(),
    ...timestamp.shape,
  }),
  fields.extend({
    engine: z.literal('daily_checkin'),
    defaults: rewardDefaults.optional(),
    ...timestamp.shape,
  }),
  fields.extend({
    engine: z.literal('once_claim'),
    defaults: rewardDefaults.optional(),
    ...timestamp.shape,
  }),
  fields.extend({
    engine: z.literal('pack_bonus'),
    defaults: packActivityTypeDefaults.optional(),
    ...timestamp.shape,
  }),
]);
export type CustomActivityType = z.infer<typeof customActivityTypeSchema>;

export type ActivityTypeRecord = Omit<ActivityTypeCreate, 'engine'> & {
  id: string;
  engine: ActivityEngineKey;
  builtin: boolean;
  riskCapable: boolean;
  usageCount: number;
  activeUsageCount: number;
  createdAt?: string;
  updatedAt?: string;
};

const builtinSlugs = {
  guest_trial: 'guest-trial',
  daily_checkin: 'daily-checkin',
  once_claim: 'once-claim',
  pack_bonus: 'pack-bonus',
  signup_bonus: 'signup-bonus',
} as const;

export function builtinActivityTypeSlug(engine: ActivityEngineKey) {
  return builtinSlugs[engine];
}

export const builtinActivityTypes: readonly ActivityTypeRecord[] =
  activityEngines.map(({ key, nameZh, nameEn, riskCapable }) => ({
    id: builtinActivityTypeId(key),
    engine: key,
    slug: builtinSlugs[key],
    nameZh,
    nameEn,
    descriptionZh: '',
    descriptionEn: '',
    builtin: true,
    status: 'active',
    defaultRiskLink: false,
    riskCapable,
    usageCount: 0,
    activeUsageCount: 0,
  }));

export function isBuiltinActivityTypeId(id: string) {
  return builtinActivityTypes.some((type) => type.id === id);
}

export type ActivityEngineAccess = ActivityEngineDefinition & {
  canRead: boolean;
  canWrite: boolean;
};

export type ActivityTypesReport = {
  revision: number;
  engines: ActivityEngineAccess[];
  items: ActivityTypeRecord[];
};
