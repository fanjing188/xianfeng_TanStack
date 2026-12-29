import { z } from 'zod';

export const packPromoRegistryId = 'pack-promos';
export const packPoolPrefix = 'credits:pack-promo:';
export const packReferencePrefix = 'pack-promo:';

const maxCredits = 2_147_483_647;
const draftFields = z.strictObject({
  name: z.string().trim().min(1).max(80),
  typeId: z.string().trim().min(1).max(64).optional(),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  cap: z.int().min(1).max(maxCredits),
  bonuses: z.record(z.string().min(1).max(191), z.int().min(0).max(maxCredits)),
});
export const packActivityTypeDefaults = draftFields
  .pick({ cap: true, bonuses: true })
  .partial()
  .refine(
    ({ cap, bonuses }) =>
      !bonuses ||
      (Object.values(bonuses).some((bonus) => bonus > 0) &&
        Object.values(bonuses).every(
          (bonus) => cap === undefined || bonus <= cap
        ))
  );
const draftSchema = draftFields.refine(
  ({ start, end, cap, bonuses }) =>
    Date.parse(start) < Date.parse(end) &&
    Object.values(bonuses).some((bonus) => bonus > 0) &&
    Object.values(bonuses).every((bonus) => bonus <= cap)
);
export const packPromoSchema = draftSchema.safeExtend({
  id: z.uuid(),
  status: z.enum(['draft', 'active', 'paused', 'ended']),
});
const revision = z
  .int()
  .nonnegative()
  .max(maxCredits - 1);
export const packCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), revision, promo: draftSchema }),
  z.strictObject({
    action: z.literal('update'),
    revision,
    id: z.uuid(),
    promo: draftSchema,
  }),
  z.strictObject({
    action: z.enum(['publish', 'pause', 'end', 'delete']),
    revision,
    id: z.uuid(),
  }),
]);

export type PackCommand = z.infer<typeof packCommandSchema>;
export type PackPromo = z.infer<typeof packPromoSchema>;
export type PackRow = PackPromo & {
  revision: number;
  held: number;
  spent: number;
};
export type PackReport = {
  revision: number;
  items: PackRow[];
  products: { id: string; name: string; credits: number }[];
};

// A later type preset must never extend the set of rewarded packs on edit or copy.
export function packDraftBonuses(
  products: PackReport['products'],
  source?: Record<string, number>,
  preset?: Record<string, number>
): Record<string, string> {
  const amounts = source ?? preset;
  return Object.fromEntries(
    products.map(({ id }) => [id, String(amounts?.[id] ?? 0)])
  );
}

export const publicBonusQuote = z.strictObject({
  campaignId: z.string().min(1).max(100),
  bonusCredits: z.int().positive().max(maxCredits),
  totalCredits: z.int().positive().max(maxCredits),
  endsAt: z.iso.datetime({ offset: true }),
});
export type PublicBonusQuote = z.infer<typeof publicBonusQuote>;
export type PackOffer = PublicBonusQuote & {
  productId: string;
  provider?: 'waffo';
  creditsValidDays: number | null;
};

export function isPackPromoActive(promo: PackPromo, now: number) {
  return (
    promo.status === 'active' &&
    Date.parse(promo.start) <= now &&
    now < Date.parse(promo.end)
  );
}

export function packCheckoutQuote(
  offer: PackOffer | undefined,
  provider: string
) {
  if (!offer || (offer.provider && offer.provider !== provider)) return;
  const { campaignId, bonusCredits, totalCredits, endsAt } = offer;
  return { campaignId, bonusCredits, totalCredits, endsAt };
}
