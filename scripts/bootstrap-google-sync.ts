import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { and, eq, not, sql } from 'drizzle-orm';

import { permission, role, rolePermission } from '../src/config/db/schema';
import {
  TRAFFIC_GOOGLE_SYNC_PERMISSION as code,
  ROLES,
  RoleStatus,
} from '../src/core/auth/rbac';
import { db } from '../src/core/db';
import { atomic, guard } from '../src/core/db/atomic';

const supportedProviders = [
  'sqlite',
  'turso',
  'postgres',
  'postgresql',
  'mysql',
];
const usage =
  'Usage: node --import tsx scripts/bootstrap-google-sync.ts --grant-to-super-admin';
const activeOwner = and(
  eq(role.name, ROLES.SUPER_ADMIN),
  eq(role.status, RoleStatus.ACTIVE)
)!;

async function hasGrant(roleId: string) {
  const [grant] = await db()
    .select({ id: rolePermission.id })
    .from(rolePermission)
    .innerJoin(permission, eq(rolePermission.permissionId, permission.id))
    .innerJoin(role, eq(rolePermission.roleId, role.id))
    .where(and(eq(role.id, roleId), activeOwner, eq(permission.code, code)))
    .limit(1);
  return Boolean(grant);
}

async function main(args: string[]) {
  if (args.length !== 1 || args[0] !== '--grant-to-super-admin') {
    console.error(usage);
    return 1;
  }
  const provider = process.env.DATABASE_PROVIDER ?? '';
  if (
    !process.env.DATABASE_URL?.trim() ||
    !supportedProviders.includes(provider)
  ) {
    console.error(
      'Set DATABASE_URL and a supported DATABASE_PROVIDER explicitly (SQLite, Turso, PostgreSQL or MySQL).'
    );
    return 1;
  }
  const [target] = await db()
    .select({ id: role.id })
    .from(role)
    .where(activeOwner)
    .limit(1);
  if (!target) {
    console.error(
      'An active super_admin role is required. Initialize RBAC only on a new database.'
    );
    return 1;
  }
  if (await hasGrant(target.id)) {
    console.log(`${ROLES.SUPER_ADMIN} already holds ${code}.`);
    return 0;
  }
  const [defined] = await db()
    .select({ id: permission.id })
    .from(permission)
    .where(eq(permission.code, code))
    .limit(1);
  const permissionId = defined?.id ?? randomUUID();
  const batch = provider === 'sqlite' || provider === 'turso';
  try {
    await atomic((q) => [
      // SQL servers lock the role row. In batch mode, match only an invalid
      // target so the guard's UPDATE never touches the active role's metadata.
      guard({
        table: role,
        column: 'status',
        where: batch
          ? and(eq(role.id, target.id), not(activeOwner))
          : eq(role.id, target.id),
        require: batch ? sql`1 = 0` : activeOwner,
        message: 'Active super_admin role required',
      }),
      !defined &&
        q.insert(permission).values({
          id: permissionId,
          code,
          resource: 'analytics.traffic.google',
          action: 'sync',
          title: 'Sync Google Traffic Reports',
          description:
            'Run, schedule, or backfill Search Console and GA4 reports from a browser session',
        }),
      q.insert(rolePermission).values({
        // Bootstrap always targets one role. The primary key prevents duplicate
        // bootstrap grants even when separate invocations race a pre-read.
        id: 'bootstrap_google_traffic_sync_super_admin',
        roleId: target.id,
        permissionId,
      }),
    ]);
  } catch (error) {
    if (!(await hasGrant(target.id))) throw error;
    console.log(`${ROLES.SUPER_ADMIN} already holds ${code}.`);
    return 0;
  }
  if (!(await hasGrant(target.id)))
    throw new Error('Grant was not found on readback');
  console.log(`Granted ${code} to ${ROLES.SUPER_ADMIN}.`);
  return 0;
}

function isSqliteBusy(error: unknown) {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (
      'code' in cause &&
      typeof cause.code === 'string' &&
      /^SQLITE_BUSY(?:_|$)/.test(cause.code)
    ) {
      return true;
    }
  }
  return false;
}

async function run(args: string[]) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await main(args);
    } catch (error) {
      if (
        attempt >= 6 ||
        process.env.DATABASE_PROVIDER !== 'sqlite' ||
        !isSqliteBusy(error)
      ) {
        throw error;
      }
      // Reload the role and grant in case the writer acquired the grant while
      // this invocation was blocked. A failed batch publishes no partial grant.
      await delay(25 * 2 ** attempt);
    }
  }
}

run(process.argv.slice(2)).then(
  (code) => process.exit(code),
  () => {
    // Driver errors may include connection details. Do not print them.
    console.error(
      'Google sync bootstrap failed. Check the target database and RBAC schema.'
    );
    process.exit(1);
  }
);
