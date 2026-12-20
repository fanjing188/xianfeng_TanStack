import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  atomic,
  AtomicGuardError,
  guard,
  type AtomicStep,
} from '@/core/db/atomic';
import { trafficGoogleSync as table } from '@/config/db/schema';

export const syncProviders = ['gsc', 'ga4'] as const;
export type SyncProvider = (typeof syncProviders)[number];
export type SyncHours = 0 | 1 | 6 | 12 | 24;
export type SyncResult = 'success' | 'partial' | 'error';
export type SyncRow = typeof table.$inferSelect;
export type SyncSnapshot = Record<string, unknown>;
export const syncDefaults: Record<SyncProvider, SyncHours> = { gsc: 6, ga4: 1 };
export const syncHour = 3_600_000;
export const syncDay = 24 * syncHour;

type Steps = (q: ReturnType<typeof db>) => AtomicStep[];

export async function getSyncRow(
  provider: SyncProvider
): Promise<SyncRow | undefined> {
  const [row] = await db()
    .select()
    .from(table)
    .where(eq(table.provider, provider));
  return row;
}

async function ensureSyncRow(provider: SyncProvider, hours?: SyncHours) {
  const insert = db()
    .insert(table)
    .values({
      provider,
      hours: hours ?? syncDefaults[provider],
      state: 'idle',
    });
  await insert.onConflictDoUpdate({
    target: table.provider,
    set: { hours: hours ?? sql`${table.hours}` },
  });
}

export async function setSyncHours(provider: SyncProvider, hours: SyncHours) {
  await ensureSyncRow(provider, hours);
}

// Keep the previous cache when claiming another run for the same grant. Both
// lease ownership and eligibility are checked in the database, not in memory.
export async function claimSync(
  provider: SyncProvider,
  generation: string,
  leaseId: string,
  now: number,
  scheduled: boolean,
  leaseMs: number,
  steps?: Steps,
  expected?: SyncRow | null
) {
  await ensureSyncRow(provider);
  const key = eq(table.provider, provider);
  const same = eq(table.generation, generation);
  const expired = lte(table.leaseUntil, now);
  const eligible = and(
    or(isNull(table.leaseId), expired),
    expected === undefined
      ? undefined
      : and(
          expected?.generation == null
            ? isNull(table.generation)
            : eq(table.generation, expected.generation),
          expected?.lastAttempt == null
            ? isNull(table.lastAttempt)
            : eq(table.lastAttempt, expected.lastAttempt),
          expected?.leaseId == null
            ? isNull(table.leaseId)
            : eq(table.leaseId, expected.leaseId)
        ),
    scheduled
      ? sql`${table.hours} > 0 and (coalesce(${same}, false) = false or ${expired} or ${table.lastAttempt} is null or ${table.lastAttempt} + ${table.hours} * ${syncHour} <= ${now})`
      : undefined
  )!;
  try {
    await atomic((q) => [
      guard({
        table,
        column: 'hours',
        where: key,
        require: sql`coalesce(${eligible}, false)`,
        message: 'sync_busy',
      }),
      q
        .update(table)
        .set({
          leaseId,
          leaseUntil: now + leaseMs,
          lastAttempt: now,
          lastSuccess: sql`case when ${same} then ${table.lastSuccess} else null end`,
          snapshot: sql`case when ${same} then ${table.snapshot} else null end`,
          generation,
          state: 'running',
        })
        .where(key),
      ...(steps?.(q) ?? []),
    ]);
  } catch (error) {
    if (error instanceof AtomicGuardError) return undefined;
    throw error;
  }
  const row = await getSyncRow(provider);
  return row?.leaseId === leaseId ? row : undefined;
}

export function syncSnapshot(
  row: SyncRow | undefined,
  generation: string
): SyncSnapshot {
  if (row?.generation !== generation || !row.snapshot) return {};
  const result: unknown = JSON.parse(row.snapshot);
  return result !== null && typeof result === 'object' && !Array.isArray(result)
    ? { ...result }
    : {};
}

export async function finishSync(
  row: SyncRow,
  state: SyncResult,
  now: number,
  snapshot: SyncSnapshot,
  steps?: Steps
) {
  if (!row.leaseId || !row.generation) return false;
  const key = eq(table.provider, row.provider);
  const ownsLease = sql`${table.leaseId} = ${row.leaseId} and ${table.generation} = ${row.generation} and ${table.leaseUntil} > ${now}`;
  try {
    await atomic((q) => [
      guard({
        table,
        column: 'hours',
        where: key,
        require: sql`coalesce(${ownsLease}, false)`,
        message: 'sync_lease_lost',
      }),
      q
        .update(table)
        .set({
          state,
          leaseId: null,
          leaseUntil: null,
          lastSuccess: state === 'success' ? now : row.lastSuccess,
          snapshot: JSON.stringify(snapshot),
        })
        .where(key),
      ...(steps?.(q) ?? []),
    ]);
    return true;
  } catch (error) {
    if (error instanceof AtomicGuardError) return false;
    throw error;
  }
}
