import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  or,
  sql,
  sum,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import { envConfigs } from '@/config';
import { credit } from '@/config/db/schema';
import { signupActive } from '@/lib/activity-admin';
import { getSnowId, getUuid } from '@/lib/hash';

// --- Enums ---

export enum CreditStatus {
  ACTIVE = 'active',
  EXPIRED = 'expired',
  DELETED = 'deleted',
}

export enum CreditTransactionType {
  GRANT = 'grant',
  CONSUME = 'consume',
}

export enum CreditTransactionScene {
  PAYMENT = 'payment',
  SUBSCRIPTION = 'subscription',
  RENEWAL = 'renewal',
  GIFT = 'gift',
  REWARD = 'reward',
  REFUND = 'refund',
}

type NewCredit = typeof credit.$inferInsert;

// --- Expiration ---

export function calculateCreditExpirationTime(params: {
  creditsValidDays: number;
  currentPeriodEnd?: Date;
}): Date | null {
  const { creditsValidDays, currentPeriodEnd } = params;

  if (!creditsValidDays || creditsValidDays <= 0) {
    return null; // never expires
  }

  if (currentPeriodEnd) {
    return new Date(currentPeriodEnd.getTime());
  }

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + creditsValidDays);
  return expiresAt;
}

function validCreditConditions(userId: string, now = new Date()) {
  return and(
    eq(credit.userId, userId),
    eq(credit.transactionType, CreditTransactionType.GRANT),
    eq(credit.status, CreditStatus.ACTIVE),
    gt(credit.remainingCredits, 0),
    or(isNull(credit.expiresAt), gt(credit.expiresAt, now))
  );
}

const creditSpendOrder = [
  sql`case when ${credit.expiresAt} is null then 1 else 0 end`,
  asc(credit.expiresAt),
  asc(credit.createdAt),
  asc(credit.id),
];

// --- Balance ---

export async function getBalance(userId: string): Promise<number> {
  const [result] = await db()
    .select({ total: sum(credit.remainingCredits) })
    .from(credit)
    .where(validCreditConditions(userId));

  return parseInt(result?.total || '0');
}

// --- Grant ---

export function planGrant(params: {
  transactionNo?: string;
  userId: string;
  userEmail?: string;
  credits: number;
  description?: string;
  orderNo?: string;
  subscriptionNo?: string;
  scene?: string;
  expiresAt?: Date | null;
}) {
  const newCredit: NewCredit = {
    id: getUuid(),
    userId: params.userId,
    userEmail: params.userEmail || '',
    transactionNo: params.transactionNo ?? getSnowId(),
    transactionType: CreditTransactionType.GRANT,
    transactionScene: params.scene || CreditTransactionScene.GIFT,
    credits: params.credits,
    remainingCredits: params.credits,
    status: CreditStatus.ACTIVE,
    description: params.description || 'Grant credit',
    orderNo: params.orderNo || '',
    subscriptionNo: params.subscriptionNo || '',
    expiresAt: params.expiresAt !== undefined ? params.expiresAt : null,
  };

  return { newCredit, step: (q: any) => q.insert(credit).values(newCredit) };
}
export async function grant(params: Parameters<typeof planGrant>[0]) {
  const { newCredit, step } = planGrant(params);
  await step(db());
  return newCredit;
}

// --- Consume (FIFO) ---

const spendPageSize = 256;
const spendGrantBudget = 12_000;
// Each balance check binds three values per grant, plus the shared filters.
const grantAmountChunkSize = 31;
const grantIdChunkSize = 90;

type ConsumedItem = {
  creditId: string;
  transactionNo: string;
  creditsConsumed: number;
  creditsBefore: number;
  creditsAfter: number;
};

type SpendCursor = {
  id: string;
  expiresAt: string | null;
  createdAt: string;
};

export class CreditSpendBudgetError extends Error {
  readonly code = 'credit_spend_budget_exceeded';

  constructor() {
    super(`Credit consumption requires more than ${spendGrantBudget} grants`);
    this.name = 'CreditSpendBudgetError';
  }
}

function afterSpendCursor(cursor?: SpendCursor) {
  if (!cursor) return;

  const afterCreation = or(
    sql`${credit.createdAt} > ${cursor.createdAt}`,
    and(
      sql`${credit.createdAt} = ${cursor.createdAt}`,
      gt(credit.id, cursor.id)
    )
  );
  if (cursor.expiresAt === null) {
    return and(isNull(credit.expiresAt), afterCreation);
  }
  return or(
    isNull(credit.expiresAt),
    sql`${credit.expiresAt} > ${cursor.expiresAt}`,
    and(sql`${credit.expiresAt} = ${cursor.expiresAt}`, afterCreation)
  );
}

async function readSpendItems(userId: string, amount: number) {
  const available = validCreditConditions(userId);
  const items: ConsumedItem[] = [];
  let remaining = amount;
  let cursor: SpendCursor | undefined;

  while (remaining > 0) {
    // A lookahead distinguishes exact budget exhaustion from an incomplete scan.
    const limit = Math.min(spendPageSize, spendGrantBudget + 1 - items.length);
    const cursorType =
      envConfigs.database_provider === 'mysql' ? sql`char` : sql`text`;
    const page = await db()
      .select({
        id: credit.id,
        transactionNo: credit.transactionNo,
        remainingCredits: credit.remainingCredits,
        // Keep PostgreSQL's full timestamp precision in the cursor.
        expiresAt: sql<
          string | null
        >`cast(${credit.expiresAt} as ${cursorType})`,
        createdAt: sql<string>`cast(${credit.createdAt} as ${cursorType})`,
      })
      .from(credit)
      .where(and(available, afterSpendCursor(cursor)))
      .orderBy(...creditSpendOrder)
      .limit(limit);

    for (const grant of page) {
      if (items.length === spendGrantBudget) throw new CreditSpendBudgetError();
      const creditsConsumed = Math.min(remaining, grant.remainingCredits);
      items.push({
        creditId: grant.id,
        transactionNo: grant.transactionNo,
        creditsConsumed,
        creditsBefore: grant.remainingCredits,
        creditsAfter: grant.remainingCredits - creditsConsumed,
      });
      remaining -= creditsConsumed;
      if (remaining === 0) return items;
    }
    if (page.length < limit) return null;
    cursor = page.at(-1);
  }
  return items;
}

function grantChunks<T>(items: T[], size: number) {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    chunks.push(items.slice(i, i + size));
  return chunks;
}

function grantAmounts(items: [string, number][]) {
  const integer =
    envConfigs.database_provider === 'mysql' ? sql`signed` : sql`integer`;
  const cases = sql.join(
    items.map(
      ([id, amount]) => sql`when ${id} then cast(${amount} as ${integer})`
    ),
    sql` `
  );
  return sql`case ${credit.id} ${cases} end`;
}

// MySQL TEXT is limited to 65,535 bytes. Keep large receipts in the same
// transaction using hidden, zero-value ledger rows without changing the schema.
function receiptSteps(q: ReturnType<typeof db>, receipt: NewCredit) {
  const detail = receipt.consumedDetail!;
  if (
    envConfigs.database_provider !== 'mysql' ||
    new TextEncoder().encode(detail).length <= 65535
  )
    return [q.insert(credit).values(receipt)];
  const parts: NewCredit[] = [];
  // UTF-8 takes at most three bytes per UTF-16 code unit. Keep pairs intact.
  for (let start = 0; start < detail.length; ) {
    let end = Math.min(start + 21000, detail.length);
    if (end < detail.length && /[\uD800-\uDBFF]/.test(detail[end - 1])) end--;
    parts.push({
      id: getUuid(),
      userId: receipt.userId,
      transactionNo: `detail_${receipt.id}_${parts.length}`,
      transactionType: 'receipt_part',
      status: CreditStatus.DELETED,
      deletedAt: new Date(),
      credits: 0,
      remainingCredits: 0,
      consumedDetail: detail.slice(start, end),
    });
    start = end;
  }
  return [
    q.insert(credit).values({
      ...receipt,
      consumedDetail: JSON.stringify({ v: 1, parts: parts.length }),
    }),
    ...grantChunks(parts, 5).map((chunk) => q.insert(credit).values(chunk)),
  ];
}

async function receiptItems(
  record: typeof credit.$inferSelect
): Promise<ConsumedItem[]> {
  const data = JSON.parse(record.consumedDetail!);
  if (Array.isArray(data)) return data;
  if (
    data?.v !== 1 ||
    !Number.isSafeInteger(data.parts) ||
    data.parts < 1 ||
    data.parts > 12000
  )
    throw Error('Invalid credit receipt');
  const keys = Array.from(
    { length: data.parts },
    (_, i) => `detail_${record.id}_${i}`
  );
  const parts = new Map<string, string>();
  for (const chunk of grantChunks(keys, grantIdChunkSize)) {
    const rows = await db()
      .select({ key: credit.transactionNo, detail: credit.consumedDetail })
      .from(credit)
      .where(
        and(
          eq(credit.userId, record.userId),
          eq(credit.transactionType, 'receipt_part'),
          inArray(credit.transactionNo, chunk)
        )
      );
    for (const row of rows) if (row.detail) parts.set(row.key, row.detail);
  }
  if (!keys.every((key) => parts.has(key)))
    throw Error('Incomplete credit receipt');
  const items: ConsumedItem[] = JSON.parse(
    keys.map((key) => parts.get(key)).join('')
  );
  if (
    !Array.isArray(items) ||
    items.some(
      (item) =>
        !Number.isSafeInteger(item.creditsConsumed) || item.creditsConsumed <= 0
    ) ||
    items.reduce((n, item) => n + item.creditsConsumed, 0) !== -record.credits
  )
    throw Error('Invalid credit receipt');
  return items;
}

function applySpend(q: any, consumedCredit: NewCredit, items: ConsumedItem[]) {
  const message = 'Insufficient credits';
  const available = validCreditConditions(consumedCredit.userId);
  const chunks = grantChunks(items, grantAmountChunkSize).map((chunk) => ({
    where: inArray(
      credit.id,
      chunk.map((item) => item.creditId)
    ),
    amounts: grantAmounts(
      chunk.map((item) => [item.creditId, item.creditsConsumed])
    ),
  }));
  const balances = chunks.map(({ where, amounts }) =>
    guard({
      table: credit,
      column: 'userId',
      where,
      require: and(available, sql`${credit.remainingCredits} >= ${amounts}`)!,
      message,
    })
  );
  // The newly inserted receipt anchors existence checks even if every grant
  // in a chunk disappeared after planning.
  const existence = grantChunks(items, grantIdChunkSize).map((chunk) => {
    const ids = chunk.map((item) => item.creditId);
    return guard({
      table: credit,
      column: 'userId',
      where: eq(credit.id, consumedCredit.id),
      require: sql`(select count(*) from ${credit} where ${inArray(credit.id, ids)}) = ${ids.length}`,
      message,
    });
  });
  return [
    ...balances,
    ...receiptSteps(q, consumedCredit),
    ...existence,
    ...chunks.map(({ where, amounts }) =>
      q
        .update(credit)
        .set({ remainingCredits: sql`${credit.remainingCredits} - ${amounts}` })
        .where(where)
    ),
  ];
}

/**
 * Guards: none of these grants went negative (a concurrent spend got there
 * first). Chunked because D1 binds at most 100 parameters per statement.
 */
function grantsStayNonNegative(ids: string[]) {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 90) chunks.push(ids.slice(i, i + 90));
  return chunks.map((chunk) =>
    guard({
      table: credit,
      column: 'userId',
      where: inArray(credit.id, chunk),
      require: gte(credit.remainingCredits, 0),
      message: 'Insufficient credits',
    })
  );
}

/**
 * Plan a FIFO consumption without writing anything: returns the steps for
 * `atomic()` (so callers can bundle them with their own writes, as ai-tasks
 * does) plus the consumption record, or null when the scanned balance is too
 * low. An incomplete scan throws CreditSpendBudgetError. Relative deductions
 * commit only while each grant is active and covers its assigned amount.
 */
export async function planConsume(params: {
  userId: string;
  userEmail?: string;
  credits: number;
  scene?: string;
  description?: string;
  metadata?: string;
}): Promise<{
  consumedCredit: NewCredit;
  steps: (q: any) => AtomicStep[];
} | null> {
  const {
    userId,
    userEmail,
    credits: amount,
    scene,
    description,
    metadata,
  } = params;
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('Credits to consume must be a positive integer');
  }

  const consumedItems = await readSpendItems(userId, amount);
  if (!consumedItems) return null;

  const consumedCredit: NewCredit = {
    id: getUuid(),
    userId,
    userEmail: userEmail || '',
    transactionNo: getSnowId(),
    transactionType: CreditTransactionType.CONSUME,
    transactionScene: scene || '',
    status: CreditStatus.ACTIVE,
    description: description || '',
    credits: -amount,
    remainingCredits: 0,
    consumedDetail: JSON.stringify(consumedItems),
    metadata: metadata || '',
  };

  return {
    consumedCredit,
    steps: (q) => applySpend(q, consumedCredit, consumedItems),
  };
}

/** Retries when a concurrent spend wins the race, then gives up as insufficient. */
export async function consume(params: {
  userId: string;
  userEmail?: string;
  credits: number;
  scene?: string;
  description?: string;
  metadata?: string;
}): Promise<{ success: boolean; consumedCredit?: NewCredit }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = await planConsume(params);
    if (!plan) return { success: false };
    try {
      await atomic(plan.steps);
      return { success: true, consumedCredit: plan.consumedCredit };
    } catch (error) {
      if (!(error instanceof AtomicGuardError)) throw error;
    }
  }
  return { success: false };
}

// --- Deduct for a refunded order ---

/**
 * Plan clawing back up to `credits` for a refunded order. Takes the order's
 * own unspent grant first, then other valid grants by expiry. Never drives the
 * balance below zero — `deducted` is how many credits will actually come off.
 */
export async function planDeductForRefund(params: {
  userId: string;
  userEmail?: string;
  orderNo: string;
  credits: number;
  description?: string;
}): Promise<{ deducted: number; steps: (q: any) => AtomicStep[] }> {
  const { userId, userEmail, orderNo, credits: amount, description } = params;
  if (!amount || amount <= 0) return { deducted: 0, steps: () => [] };

  const grants: (typeof credit.$inferSelect)[] = await db()
    .select()
    .from(credit)
    .where(validCreditConditions(userId))
    .orderBy(
      sql`case when ${credit.orderNo} = ${orderNo} then 0 else 1 end`,
      ...creditSpendOrder
    );

  let remainingToDeduct = amount;
  const consumedItems: ConsumedItem[] = [];
  for (const item of grants) {
    if (remainingToDeduct <= 0) break;
    const toDeduct = Math.min(remainingToDeduct, item.remainingCredits);
    consumedItems.push({
      creditId: item.id,
      transactionNo: item.transactionNo,
      creditsConsumed: toDeduct,
      creditsBefore: item.remainingCredits,
      creditsAfter: item.remainingCredits - toDeduct,
    });
    remainingToDeduct -= toDeduct;
  }

  const deducted = amount - remainingToDeduct;
  if (deducted === 0) return { deducted: 0, steps: () => [] };

  return {
    deducted,
    steps: (q) => [
      ...consumedItems.map((item) =>
        q
          .update(credit)
          .set({
            remainingCredits: sql`${credit.remainingCredits} - ${item.creditsConsumed}`,
          })
          .where(eq(credit.id, item.creditId))
      ),
      ...grantsStayNonNegative(consumedItems.map((i) => i.creditId)),
      ...receiptSteps(q, {
        id: getUuid(),
        userId,
        userEmail: userEmail || '',
        orderNo,
        transactionNo: getSnowId(),
        transactionType: CreditTransactionType.CONSUME,
        transactionScene: CreditTransactionScene.REFUND,
        status: CreditStatus.ACTIVE,
        description: description || 'Refund deduct',
        credits: -deducted,
        remainingCredits: 0,
        consumedDetail: JSON.stringify(consumedItems),
      } satisfies NewCredit),
    ],
  };
}

// --- Revoke (restore credits from a consumed record) ---

export async function planRevoke(
  consumeCreditId: string,
  task?: { id: string; userId: string; costCredits: number }
) {
  const [consumeRecord] = await db()
    .select()
    .from(credit)
    .where(
      and(
        eq(credit.id, consumeCreditId),
        eq(credit.transactionType, CreditTransactionType.CONSUME),
        eq(credit.status, CreditStatus.ACTIVE)
      )
    )
    .limit(1);

  if (task && consumeRecord) {
    let taskId: unknown;
    try {
      taskId = JSON.parse(consumeRecord.metadata ?? 'null')?.taskId;
    } catch {
      return;
    }
    if (
      consumeRecord.userId !== task.userId ||
      consumeRecord.transactionScene !== 'ai_task' ||
      consumeRecord.credits !== -task.costCredits ||
      taskId !== task.id
    )
      return;
  }
  if (!consumeRecord || !consumeRecord.consumedDetail) return;

  const items = await receiptItems(consumeRecord);
  if (items.length > spendGrantBudget) throw new CreditSpendBudgetError();
  const restores = new Map<string, number>();
  for (const { creditId, creditsConsumed } of items) {
    restores.set(creditId, (restores.get(creditId) ?? 0) + creditsConsumed);
  }

  return {
    steps: (q: any): AtomicStep[] => [
      // Claim the consumption record first: a retried or concurrent revoke
      // (e.g. a provider's failure callback delivered twice) must restore once.
      guard({
        table: credit,
        column: 'userId',
        where: eq(credit.id, consumeCreditId),
        require: and(
          eq(credit.status, CreditStatus.ACTIVE),
          task
            ? and(
                eq(credit.userId, task.userId),
                eq(credit.transactionScene, 'ai_task'),
                eq(credit.transactionType, CreditTransactionType.CONSUME),
                eq(credit.credits, -task.costCredits),
                eq(credit.metadata, consumeRecord.metadata!),
                eq(credit.consumedDetail, consumeRecord.consumedDetail!)
              )
            : undefined
        )!,
        message: 'Already revoked',
      }),
      q
        .update(credit)
        .set({ status: CreditStatus.DELETED })
        .where(eq(credit.id, consumeCreditId)),
      // Relative increments preserve concurrent changes and fit large receipts
      // in one batch while respecting D1's per-statement parameter limit.
      ...grantChunks([...restores], grantAmountChunkSize).map((chunk) => {
        return q
          .update(credit)
          .set({
            remainingCredits: sql`${credit.remainingCredits} + ${grantAmounts(chunk)}`,
          })
          .where(
            and(
              eq(credit.userId, consumeRecord.userId),
              eq(credit.transactionType, CreditTransactionType.GRANT),
              inArray(
                credit.id,
                chunk.map(([id]) => id)
              )
            )
          );
      }),
    ],
  };
}

export async function revoke(consumeCreditId: string) {
  const plan = await planRevoke(consumeCreditId);
  if (!plan) return;
  try {
    await atomic(plan.steps);
  } catch (error) {
    if (error instanceof AtomicGuardError) return; // already revoked
    throw error;
  }
}

// --- Auto-grant for new user ---

export async function grantForNewUser(params: {
  userId: string;
  userEmail?: string;
  configs: Record<string, string>;
}) {
  const { userId, userEmail, configs } = params;

  if (!signupActive(configs, Date.now())) return;

  const credits = Number(configs.initial_credits_amount);

  const validDays = parseInt(configs.initial_credits_valid_days) || 0;
  const description = configs.initial_credits_description || 'Initial credits';

  const expiresAt = calculateCreditExpirationTime({
    creditsValidDays: validDays,
  });

  // A retried registration hook must not mint a second signup gift.
  const { newCredit } = planGrant({
    transactionNo: `signup_${userId}`,
    userId,
    userEmail,
    credits,
    description,
    scene: CreditTransactionScene.GIFT,
    expiresAt,
  });
  if (envConfigs.database_provider === 'mysql') {
    // MySQL has no RETURNING. A duplicate is a retry only if this user's
    // deterministic signup transaction exists. Propagate all other failures.
    const database = db();
    try {
      await database.insert(credit).values(newCredit);
      return newCredit;
    } catch (error) {
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      if ((cause as { code?: string })?.code !== 'ER_DUP_ENTRY') throw error;
      const [existing] = await database
        .select({ id: credit.id })
        .from(credit)
        .where(
          and(
            eq(credit.transactionNo, newCredit.transactionNo),
            eq(credit.userId, userId)
          )
        )
        .limit(1);
      if (!existing) throw error;
      return;
    }
  }
  const [created] = await db()
    .insert(credit)
    .values(newCredit)
    .onConflictDoNothing({ target: credit.transactionNo })
    .returning({ id: credit.id });
  return created ? newCredit : undefined;
}

// --- History ---

export async function getHistory(userId: string, limit = 50) {
  return db()
    .select()
    .from(credit)
    .where(and(eq(credit.userId, userId), isNull(credit.deletedAt)))
    .orderBy(desc(credit.createdAt))
    .limit(limit);
}
