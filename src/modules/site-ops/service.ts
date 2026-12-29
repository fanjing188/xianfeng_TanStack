import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { envConfigs } from '@/config';
import { siteOpsState as table, type SiteOpsState } from '@/config/db/schema';

export async function readState(id: string): Promise<SiteOpsState | undefined> {
  const [row] = await db().select().from(table).where(eq(table.id, id));
  return row;
}

// A lease survives process loss. Revision checks also fence a late returning worker.
export async function saveState(
  id: string,
  revision: number,
  data: unknown,
  leaseId: string | null = null
) {
  const now = Date.now();
  const where = eq(table.id, id);
  await atomic((q) => {
    const insert = q.insert(table).values({ id, updatedAt: now, data: '{}' });
    return [
      envConfigs.database_provider === 'mysql'
        ? insert.onDuplicateKeyUpdate({ set: { id } })
        : insert.onConflictDoNothing(),
      guard({
        table,
        column: 'revision',
        where,
        require: eq(table.revision, revision),
        message: 'ops_conflict',
      }),
      q
        .update(table)
        .set({
          revision: revision + 1,
          updatedAt: now,
          data: JSON.stringify(data),
          leaseId,
          leaseUntil: leaseId ? now + 300000 : null,
        })
        .where(where),
    ];
  });
}
