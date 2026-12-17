// Add missing permission definitions only. Never reassign roles or users.
import { inArray } from 'drizzle-orm';

import { closeDb, db } from '@/core/db';
import { permission } from '@/config/db/schema';
import { adminOperations } from '@/lib/admin-operations';
import { getUuid } from '@/lib/hash';

const database_url = process.env.DATABASE_URL,
  database_provider = process.env.DATABASE_PROVIDER;
if (!database_url || !database_provider)
  throw Error('Specify DATABASE_PROVIDER and DATABASE_URL');
const codes = adminOperations
  .filter((op) => op.permission.startsWith('admin.rewards.'))
  .map((op) => op.permission);
try {
  const known = await db()
    .select({ code: permission.code })
    .from(permission)
    .where(inArray(permission.code, codes));
  const missing = codes.filter(
    (code) => !known.some((r: { code: string }) => r.code === code)
  );
  const apply = process.argv.includes('--apply');
  console.log(apply ? 'Adding permissions' : 'Dry run', missing);
  if (apply && missing.length)
    await db()
      .insert(permission)
      .values(
        missing.map((code) => ({
          id: getUuid(),
          code,
          resource: 'rewards',
          action: code.split('.')[2],
          title: code,
          updatedAt: new Date(),
        }))
      );
} finally {
  await closeDb({ database_url, database_provider });
}
