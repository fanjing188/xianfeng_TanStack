import { and, eq, gt, gte, inArray, lt, min, or, sum } from 'drizzle-orm';

import { db } from '@/core/db';
import { trafficHourlyStat as stat } from '@/config/db/schema';
import { pageInventory } from '@/lib/crawler-report';
import { sourceInfo } from '@/lib/traffic-channels';
import type {
  LifecycleDays,
  LifecycleRow,
  PageLifecycle,
} from '@/lib/traffic-lifecycle';

import { flushTrafficBuffer } from './service';

// Use the first retained observation, never a build timestamp or a sitemap date.
export async function getPageLifecycle(
  days: LifecycleDays
): Promise<PageLifecycle> {
  await flushTrafficBuffer();
  const now = Date.now();
  const asOf = new Date(now).toISOString();
  const dbx = db();
  const paths = pageInventory()
    .filter((x) => x.section !== 'unmapped')
    .map((x) => x.path);
  const starts: { pathGroup: string; firstHour: string }[] = await dbx
    .select({ pathGroup: stat.pathGroup, firstHour: min(stat.hourBucket) })
    .from(stat)
    .where(
      and(
        inArray(stat.pathGroup, paths),
        gt(stat.requests, 0),
        lt(stat.hourBucket, asOf)
      )
    )
    .groupBy(stat.pathGroup);
  const rows: LifecycleRow[] = [];
  // Bound each batch below D1's parameter limit. Group by host and class, not by visitor.
  for (let offset = 0; offset < starts.length; offset += 20) {
    const windows = starts
      .slice(offset, offset + 20)
      .map((s) => ({ ...s, end: Date.parse(s.firstHour) + days * 86400000 }));
    const groups: {
      pathGroup: string;
      first: string;
      sourceHost: string;
      trafficClass: string;
      requests: unknown;
    }[] = await dbx
      .select({
        pathGroup: stat.pathGroup,
        first: min(stat.hourBucket),
        sourceHost: stat.sourceHost,
        trafficClass: stat.trafficClass,
        requests: sum(stat.requests),
      })
      .from(stat)
      .where(
        and(
          gt(stat.requests, 0),
          or(
            ...windows.map((w) =>
              and(
                eq(stat.pathGroup, w.pathGroup),
                gte(stat.hourBucket, w.firstHour),
                lt(
                  stat.hourBucket,
                  new Date(Math.min(now, w.end)).toISOString()
                )
              )
            )
          )
        )
      )
      .groupBy(stat.pathGroup, stat.trafficClass, stat.sourceHost);
    for (const { pathGroup, firstHour, end } of windows) {
      const entry: LifecycleRow = {
        pathGroup,
        firstHour,
        until: new Date(Math.min(now, end)).toISOString(),
        complete: now >= end,
        firstHuman: null,
        firstSearch: null,
        firstAi: null,
        humanTotal: 0,
        humanEngaged: 0,
        requests: 0,
        botSearch: 0,
        botAi: 0,
        searchReferrals: 0,
        aiReferrals: 0,
        topSource: null,
      };
      const hosts = new Map<string, number>();
      for (const row of groups) {
        if (row.pathGroup !== pathGroup) continue;
        const n = Number(row.requests);
        entry.requests += n;
        const earlier = (prev: string | null) =>
          !prev || row.first < prev ? row.first : prev;
        switch (row.trafficClass) {
          case 'human_passive':
          case 'human_engaged': {
            entry.firstHuman = earlier(entry.firstHuman);
            entry.humanTotal += n;
            if (row.trafficClass === 'human_engaged') entry.humanEngaged += n;
            hosts.set(row.sourceHost, (hosts.get(row.sourceHost) ?? 0) + n);
            const { channel } = sourceInfo(row.sourceHost);
            if (channel === 'search') entry.searchReferrals += n;
            if (channel === 'ai') entry.aiReferrals += n;
            break;
          }
          case 'bot_search':
            entry.firstSearch = earlier(entry.firstSearch);
            entry.botSearch += n;
            break;
          case 'bot_ai':
            entry.firstAi = earlier(entry.firstAi);
            entry.botAi += n;
            break;
        }
      }
      entry.topSource =
        [...hosts].sort(
          ([a, x], [b, y]) => y - x || a.localeCompare(b)
        )[0]?.[0] ?? null;
      rows.push(entry);
    }
  }
  return {
    days,
    asOf,
    rows: rows.sort(
      (a, b) =>
        b.firstHour.localeCompare(a.firstHour) ||
        a.pathGroup.localeCompare(b.pathGroup)
    ),
  };
}
