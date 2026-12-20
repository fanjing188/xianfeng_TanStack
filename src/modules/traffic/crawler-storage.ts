import { capabilities } from '@/product/capabilities';
import { sql } from 'drizzle-orm';

import { db, hasDatabaseConfigured } from '@/core/db';
import { isCloudflareWorker } from '@/core/db/runtime';
import { envConfigs } from '@/config';
import { trafficCrawlerEvent } from '@/config/db/schema';

type CrawlerRow = typeof trafficCrawlerEvent.$inferInsert;

// 12 bound fields × 7 rows = 84, below D1's 100-parameter cap.
const BATCH_SIZE = 7;
const QUEUE_LIMIT = 500;
const queue: CrawlerRow[] = [];
let draining = false;
let inFlight = 0;

const startedAt = new Date().toISOString();
const host = (() => {
  try {
    const url = new URL(envConfigs.app_url);
    return /^https?:$/.test(url.protocol) && url.host.length <= 260
      ? url.host
      : '';
  } catch {
    return '';
  }
})();
let failed = 0;
let dropped = 0;
let lastSuccess: string | null = null;

export function crawlerHealth() {
  return {
    enabled:
      !!host &&
      process.env.TRAFFIC_CRAWLER_EVENTS_ENABLED === 'true' &&
      (capabilities.serverApi || capabilities.legacy) &&
      hasDatabaseConfigured(),
    dropped,
    failed,
    lastSuccess,
    startedAt,
    host,
  };
}

export function enqueueCrawlerEvent(event: Omit<CrawlerRow, 'id'>) {
  if (!crawlerHealth().enabled || event.host !== host) return;
  const row = { ...event, id: crypto.randomUUID() };
  // Worker I/O belongs to the request that opened it.
  if (isCloudflareWorker) return writeBatch([row]);
  if (queue.length + inFlight >= QUEUE_LIMIT) {
    dropped++;
    return;
  }
  queue.push(row);
  // Only the request that starts the drain owns its promise. Later requests
  // don't retain their Request/Response objects waiting on another write.
  if (draining) return;
  draining = true;
  return Promise.resolve().then(drain);
}

async function drain() {
  try {
    while (queue.length) {
      const batch = queue.splice(0, BATCH_SIZE);
      inFlight = batch.length;
      try {
        await writeBatch(batch);
      } finally {
        inFlight = 0;
      }
    }
  } finally {
    draining = false;
  }
}

async function writeBatch(batch: CrawlerRow[]) {
  try {
    await persistCrawlerEvents(batch);
    lastSuccess = new Date().toISOString();
  } catch {
    // Diagnostics contain only coverage counts.
    failed += batch.length;
  }
}

export async function persistCrawlerEvents(rows: CrawlerRow[]) {
  if (!rows.length) return;
  if (rows.length > BATCH_SIZE)
    throw new Error('Crawler event batch exceeds limit');
  const insert = db().insert(trafficCrawlerEvent).values(rows);
  if (envConfigs.database_provider === 'mysql') {
    await insert.onDuplicateKeyUpdate({
      set: { id: sql`${trafficCrawlerEvent.id}` },
    });
  } else {
    await insert.onConflictDoNothing({ target: trafficCrawlerEvent.id });
  }
}
