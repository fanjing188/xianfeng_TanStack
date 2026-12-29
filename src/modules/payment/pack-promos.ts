import { and, eq, exists, like, sql } from 'drizzle-orm';

import { assertActivityTypeUsable } from '@/core/activity-types';
import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import { PaymentType } from '@/core/payment/types';
import { envConfigs } from '@/config';
import { order, promotionBudget, riskRule, user } from '@/config/db/schema';
import {
  checkoutCreditTerms,
  getPricingProduct,
  listPricingProducts,
  type PricingProduct,
  type PurchaseBonusSnapshot,
} from '@/config/pricing';
import {
  isPackPromoActive,
  packCommandSchema,
  packPoolPrefix,
  packPromoRegistryId,
  packPromoSchema,
  type PackCommand,
  type PackOffer,
  type PackPromo,
  type PackReport,
  type PackRow,
} from '@/lib/pack-promo';

import { packBonusOrderReference } from './pack-bonus-hold';

const registry = eq(riskRule.id, packPromoRegistryId);

async function readRegistry() {
  const [row] = await db().select().from(riskRule).where(registry);
  return row as typeof riskRule.$inferSelect | undefined;
}

function parsePromos(data: string): PackPromo[] {
  try {
    return packPromoSchema.array().parse(JSON.parse(data));
  } catch {
    throw new Error('pack_promo_invalid_data');
  }
}

export async function getPackPromos(): Promise<PackReport> {
  const row = await readRegistry();
  const products = listPricingProducts()
    .filter(isPackPromoProduct)
    .map(({ productId, productName, credits }) => ({
      id: productId,
      name: productName,
      credits,
    }));
  if (!row) return { revision: 0, items: [], products };
  const pools: (typeof promotionBudget.$inferSelect)[] = await db()
    .select()
    .from(promotionBudget)
    .where(like(promotionBudget.id, `${packPoolPrefix}%`));
  const byId = new Map(pools.map((pool) => [pool.id, pool]));
  return {
    revision: row.revision,
    products,
    items: parsePromos(row.data).map((promo) => {
      const pool = byId.get(packPoolPrefix + promo.id);
      return {
        ...promo,
        revision: row.revision,
        held: pool?.held ?? 0,
        spent: pool?.spent ?? 0,
      };
    }),
  };
}

export async function activePackPromo(
  now = Date.now()
): Promise<PackRow | undefined> {
  const row = await readRegistry();
  if (!row) return;
  const promo = parsePromos(row.data).find((p) => isPackPromoActive(p, now));
  if (!promo) return;
  const [pool] = await db()
    .select()
    .from(promotionBudget)
    .where(eq(promotionBudget.id, packPoolPrefix + promo.id));
  if (!pool) return;
  return {
    ...promo,
    revision: row.revision,
    held: pool.held,
    spent: pool.spent,
  };
}

function overlaps(
  a: Pick<PackPromo, 'start' | 'end'>,
  b: Pick<PackPromo, 'start' | 'end'>
) {
  return (
    Date.parse(a.start) < Date.parse(b.end) &&
    Date.parse(b.start) < Date.parse(a.end)
  );
}

export async function savePackPromo(input: PackCommand): Promise<void> {
  await preparePackPromo(input, false);
}
export async function preflightPackPromo(input: PackCommand) {
  return preparePackPromo(input, true);
}
async function preparePackPromo(input: PackCommand, inspect: boolean) {
  const parsed = packCommandSchema.safeParse(input);
  if (!parsed.success) throw new Error('pack_promo_invalid');
  const command = parsed.data;
  const row = await readRegistry();
  const revision = row?.revision ?? 0;
  if (command.revision !== revision)
    throw new AtomicGuardError('pack_promo_stale');
  const promos = row ? parsePromos(row.data) : [];
  let typeGuard: Awaited<ReturnType<typeof assertActivityTypeUsable>>;
  let newId: string | undefined;
  let removedPool: ReturnType<typeof eq> | undefined;
  let publishPool: { id: string; remainingAfterOne: number } | undefined;
  if (command.action === 'create') {
    validateCatalogBonuses(command.promo);
    typeGuard = await assertActivityTypeUsable(
      command.promo.typeId,
      'pack_bonus'
    );
    if (inspect) return { revision, config: command.promo, status: 'draft' };
    newId = crypto.randomUUID();
    promos.push({ ...command.promo, id: newId, status: 'draft' });
  } else {
    const promo = promos.find((p) => p.id === command.id);
    if (!promo) throw new Error('pack_promo_not_found');
    if (command.action === 'update' || command.action === 'delete') {
      if (promo.status !== 'draft')
        throw new Error('pack_promo_invalid_transition');
      if (command.action === 'update') {
        validateCatalogBonuses(command.promo);
        typeGuard = await assertActivityTypeUsable(
          command.promo.typeId ?? promo.typeId,
          'pack_bonus',
          promo.typeId
        );
        Object.assign(promo, command.promo);
      } else {
        promos.splice(promos.indexOf(promo), 1);
        removedPool = eq(promotionBudget.id, packPoolPrefix + promo.id);
      }
    } else if (
      command.action === 'publish' &&
      (promo.status === 'draft' || promo.status === 'paused')
    ) {
      if (promos.some((p) => p.status === 'active' && overlaps(promo, p)))
        throw new Error('pack_promo_overlap');
      if (Date.parse(promo.end) <= Date.now())
        throw new Error('pack_promo_expired');
      validateCatalogBonuses(promo);
      const poolId = packPoolPrefix + promo.id;
      const minimum = Math.min(
        ...Object.values(promo.bonuses).filter((bonus) => bonus > 0)
      );
      const [pool] = await db()
        .select()
        .from(promotionBudget)
        .where(eq(promotionBudget.id, poolId));
      if (!pool || pool.held + pool.spent > promo.cap - minimum)
        throw new Error('pack_promo_budget_in_use');
      publishPool = { id: poolId, remainingAfterOne: promo.cap - minimum };
      promo.status = 'active';
    } else if (command.action === 'pause' && promo.status === 'active') {
      promo.status = 'paused';
    } else if (command.action === 'end' && promo.status !== 'ended') {
      promo.status = 'ended';
    } else {
      throw new Error('pack_promo_invalid_transition');
    }
  }
  if (inspect) {
    const config =
      'id' in command
        ? promos.find((promo) => promo.id === command.id)
        : command.promo;
    return {
      revision,
      config,
      status: config && 'status' in config ? config.status : 'draft',
    };
  }
  const data = JSON.stringify(promos);
  try {
    await atomic((q) => [
      typeGuard,
      row
        ? guard({
            table: riskRule,
            column: 'revision',
            where: registry,
            require: eq(riskRule.revision, revision),
            message: 'pack_promo_stale',
          })
        : null,
      publishPool &&
        guard({
          table: promotionBudget,
          column: 'held',
          where: eq(promotionBudget.id, publishPool.id),
          require: sql`${promotionBudget.held} + ${promotionBudget.spent} <= ${publishPool.remainingAfterOne}`,
          message: 'pack_promo_budget_in_use',
        }),
      removedPool &&
        guard({
          table: riskRule,
          column: 'data',
          where: registry,
          require: exists(
            q
              .select({ present: sql`1` })
              .from(promotionBudget)
              .where(removedPool)
          ),
          message: 'pack_promo_budget_in_use',
        }),
      removedPool &&
        guard({
          table: promotionBudget,
          column: 'held',
          where: removedPool,
          require: and(
            eq(promotionBudget.held, 0),
            eq(promotionBudget.spent, 0)
          )!,
          message: 'pack_promo_budget_in_use',
        }),
      row
        ? q
            .update(riskRule)
            .set({ revision: revision + 1, data })
            .where(registry)
        : q
            .insert(riskRule)
            .values({ id: packPromoRegistryId, revision: 1, data }),
      removedPool && q.delete(promotionBudget).where(removedPool),
      newId &&
        q
          .insert(promotionBudget)
          .values({ id: packPoolPrefix + newId, held: 0, spent: 0 }),
    ]);
  } catch (error) {
    if (!(error instanceof AtomicGuardError) && !row && (await readRegistry()))
      throw new AtomicGuardError('pack_promo_stale');
    throw error;
  }
}

export function isPackPromoProduct(
  product: PricingProduct | null
): product is PricingProduct {
  return Boolean(
    product &&
    product.type === PaymentType.ONE_TIME &&
    !product.kind &&
    product.currency.toLowerCase() === 'usd' &&
    Number.isInteger(product.priceInCents) &&
    product.priceInCents > 0 &&
    Number.isInteger(product.credits) &&
    product.credits > 0
  );
}

function validateCatalogBonuses(promo: Pick<PackPromo, 'bonuses'>) {
  for (const [id, bonus] of Object.entries(promo.bonuses)) {
    const product = getPricingProduct(id);
    if (!isPackPromoProduct(product) || product.credits + bonus > 2_147_483_647)
      throw new Error('pack_promo_invalid');
  }
}

export function getDynamicPackOffer(
  product: PricingProduct,
  promo: PackRow | undefined,
  now: number
): PackOffer | undefined {
  if (!promo || !isPackPromoProduct(product) || !isPackPromoActive(promo, now))
    return;
  // An active catalog bonus is authoritative, so the two offers never stack.
  if (checkoutCreditTerms(product, now).purchaseBonus) return;
  const bonusCredits = promo.bonuses[product.productId];
  const totalCredits = product.credits + bonusCredits;
  if (
    !Number.isInteger(bonusCredits) ||
    bonusCredits <= 0 ||
    bonusCredits + promo.held + promo.spent > promo.cap ||
    totalCredits > 2_147_483_647
  )
    return;
  return {
    productId: product.productId,
    provider: 'waffo',
    campaignId: promo.id,
    bonusCredits,
    totalCredits,
    endsAt: promo.end,
    creditsValidDays: product.creditsValidDays ?? null,
  };
}

function databaseNowMillis() {
  switch (envConfigs.database_provider) {
    case 'postgres':
    case 'postgresql':
      return sql`(extract(epoch from clock_timestamp()) * 1000)`;
    case 'mysql':
      return sql`(unix_timestamp(current_timestamp(3)) * 1000)`;
    default:
      return sql`(cast(strftime('%s','now') as integer) * 1000 + cast(substr(strftime('%f','now'),4,3) as integer))`;
  }
}

type PackOrder = typeof order.$inferInsert;

export async function reservePackPromoOrder(
  values: PackOrder,
  quote: Pick<PackRow, 'id' | 'revision'>,
  expectedBonus: PurchaseBonusSnapshot
) {
  const now = Date.now();
  const promo = await activePackPromo(now);
  const product = values.productId ? getPricingProduct(values.productId) : null;
  const offer = product && getDynamicPackOffer(product, promo, now);
  if (
    !promo ||
    !offer ||
    !product ||
    promo.id !== quote.id ||
    promo.revision !== quote.revision ||
    values.paymentProvider !== 'waffo' ||
    values.currency.toLowerCase() !== 'usd' ||
    values.paymentType !== PaymentType.ONE_TIME ||
    values.paymentInterval != null ||
    values.reference ||
    values.amount !== product.priceInCents ||
    offer.bonusCredits !== expectedBonus.bonusCredits ||
    offer.campaignId !== expectedBonus.campaignId ||
    promo.start !== expectedBonus.startsAt ||
    offer.endsAt !== expectedBonus.endsAt ||
    product.credits !== expectedBonus.baseCredits ||
    offer.totalCredits !== expectedBonus.totalCredits ||
    offer.creditsValidDays !== expectedBonus.creditsValidDays ||
    values.creditsAmount !== offer.totalCredits ||
    (values.creditsValidDays ?? null) !== offer.creditsValidDays
  )
    throw new AtomicGuardError('offer_changed');
  const reference = packBonusOrderReference(promo.id, offer.bonusCredits);
  const pool = eq(promotionBudget.id, packPoolPrefix + promo.id);
  await atomic((q) => [
    // The registry is also locked by campaign status changes.
    guard({
      table: riskRule,
      column: 'revision',
      where: registry,
      require: and(
        eq(riskRule.revision, promo.revision),
        sql`exists (select 1 from ${user} where ${user.id} = ${values.userId} and ${user.type} = 'user')`,
        sql`exists (select 1 from ${promotionBudget} where ${pool})`
      )!,
      message: 'offer_changed',
    }),
    guard({
      table: promotionBudget,
      column: 'held',
      where: pool,
      require: sql`${promotionBudget.held} + ${promotionBudget.spent} <= ${promo.cap - offer.bonusCredits}
        and ${databaseNowMillis()} >= ${Date.parse(promo.start)}
        and ${databaseNowMillis()} < ${Date.parse(promo.end)}`,
      message: 'offer_changed',
    }),
    q
      .update(promotionBudget)
      .set({ held: sql`${promotionBudget.held} + ${offer.bonusCredits}` })
      .where(pool),
    q.insert(order).values({ ...values, reference }),
  ]);
  return reference;
}
