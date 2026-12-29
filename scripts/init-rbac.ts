/**
 * RBAC Initialization Script
 *
 * Creates default roles and permissions.
 *
 * Usage:
 *   pnpm rbac:init
 *   pnpm rbac:init --admin-email=admin@example.com
 *   pnpm rbac:init --admin-email=admin@example.com --admin-password=your-password
 */

import { hashPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';

import * as schema from '../src/config/db/schema';
import { requiresExplicitAdminPermission } from '../src/core/auth/rbac';
import { capabilities } from '../src/product/capabilities';

// ─── Create DB connection based on provider ─────────────────────────────────
async function createScriptDb() {
  const provider = process.env.DATABASE_PROVIDER || 'sqlite';
  const url = process.env.DATABASE_URL || 'file:data/local.db';

  if (provider === 'postgres' || provider === 'postgresql') {
    const { drizzle } = await import('drizzle-orm/postgres-js');
    const postgres = (await import('postgres')).default;
    const client = postgres(url, { prepare: false, max: 1, idle_timeout: 10 });
    return { db: drizzle({ client }) as any, close: () => client.end() };
  }

  if (provider === 'mysql') {
    const { drizzle } = await import('drizzle-orm/mysql2');
    const mysql = await import('mysql2/promise');
    const connection = await mysql.createConnection(url);
    return {
      db: drizzle({ client: connection }) as any,
      close: () => connection.end(),
    };
  }

  // Default: SQLite / Turso via libsql
  const { createClient } = await import('@libsql/client');
  const { drizzle } = await import('drizzle-orm/libsql');
  const client = createClient({ url });
  return { db: drizzle({ client }) as any, close: () => {} };
}

const defaultPermissions = [
  {
    code: 'admin.ops.read',
    resource: 'ops',
    action: 'read',
    title: 'View site health and submission receipts',
    description: 'View site health and submission receipts',
  },
  {
    code: 'admin.ops.configure',
    resource: 'ops',
    action: 'configure',
    title: 'Set the automatic inspection schedule',
    description: 'Set the automatic inspection schedule',
  },
  {
    code: 'admin.ops.verify',
    resource: 'ops',
    action: 'verify',
    title: 'Check site configuration',
    description: 'Check site configuration',
  },
  {
    code: 'admin.ops.run',
    resource: 'ops',
    action: 'run',
    title: 'Run a site inspection',
    description: 'Run a site inspection',
  },
  {
    code: 'admin.ops.submit',
    resource: 'ops',
    action: 'submit',
    title: 'Submit changed pages and sitemaps',
    description: 'Submit changed pages and sitemaps',
  },
  {
    code: 'admin.ops.retry',
    resource: 'ops',
    action: 'retry',
    title: 'Resume the delivery queue',
    description: 'Resume the delivery queue',
  },
  {
    code: 'admin.ops.cancel',
    resource: 'ops',
    action: 'cancel',
    title: 'Pause the delivery queue',
    description: 'Pause the delivery queue',
  },
  {
    code: 'admin.ops.onboarding.read',
    resource: 'ops.onboarding',
    action: 'read',
    title: 'View launch checklist',
    description: 'View launch checklist',
  },
  {
    code: 'admin.ops.onboarding.write',
    resource: 'ops.onboarding',
    action: 'write',
    title: 'Update launch checklist',
    description: 'Update launch checklist',
  },

  // Admin access
  {
    code: 'admin.access',
    resource: 'admin',
    action: 'access',
    title: 'Admin Access',
    description: 'Access to admin area',
  },

  {
    code: 'admin.analytics.traffic.google.manage',
    resource: 'analytics.traffic.google',
    action: 'manage',
    title: 'Manage Google Traffic Connections',
    description:
      'Connect or disconnect Search Console and GA4 from a browser session',
  },
  {
    code: 'admin.analytics.traffic.google.configure',
    resource: 'analytics.traffic.google',
    action: 'configure',
    title: 'Configure Google Traffic OAuth',
    description:
      'Save dedicated Search Console or GA4 OAuth settings from a browser session',
  },
  {
    code: 'admin.analytics.traffic.google.sync',
    resource: 'analytics.traffic.google',
    action: 'sync',
    title: 'Sync Google Traffic Reports',
    description:
      'Run, schedule, or backfill Search Console and GA4 reports from a browser session',
  },
  {
    code: 'admin.analytics.traffic.read',
    resource: 'analytics.traffic',
    action: 'read',
    title: 'Read Traffic Analytics',
    description:
      'View traffic composition, crawler activity, funnels and classification samples',
  },

  // Users management
  {
    code: 'admin.users.read',
    resource: 'users',
    action: 'read',
    title: 'Read Users',
    description: 'View user list and details',
  },
  {
    code: 'admin.users.write',
    resource: 'users',
    action: 'write',
    title: 'Write Users',
    description: 'Create and update users',
  },
  {
    code: 'admin.users.delete',
    resource: 'users',
    action: 'delete',
    title: 'Delete Users',
    description: 'Delete users',
  },

  // Posts management
  {
    code: 'admin.posts.read',
    resource: 'posts',
    action: 'read',
    title: 'Read Posts',
    description: 'View post list and details',
  },
  {
    code: 'admin.posts.write',
    resource: 'posts',
    action: 'write',
    title: 'Write Posts',
    description: 'Create and update posts',
  },
  {
    code: 'admin.posts.delete',
    resource: 'posts',
    action: 'delete',
    title: 'Delete Posts',
    description: 'Delete posts',
  },

  // Guest posts (paid submissions). Review approves (publishes), asks for
  // changes, edits or unpublishes. Reject refunds the payment, so it has its
  // own code and is never granted through a wildcard.
  {
    code: 'admin.guest-posts.read',
    resource: 'guest-posts',
    action: 'read',
    title: 'Read Guest Posts',
    description: 'View guest post submissions',
  },
  {
    code: 'admin.guest-posts.review',
    resource: 'guest-posts',
    action: 'review',
    title: 'Review Guest Posts',
    description: 'Approve, request changes, edit and unpublish guest posts',
  },
  {
    code: 'admin.guest-posts.reject',
    resource: 'guest-posts',
    action: 'reject',
    title: 'Reject Guest Posts',
    description: 'Reject paid guest posts and refund them (moves money)',
  },

  {
    code: 'admin.guest.read',
    resource: 'guest',
    action: 'read',
    title: 'Read Guest Activity',
    description: 'View guest settings, activity, budgets and risk diagnostics',
  },
  {
    code: 'admin.activities.read',
    resource: 'activities',
    action: 'read',
    title: 'Review Activities',
    description: 'Review and simulate authorized activity proposals',
  },
  {
    code: 'admin.activities.write',
    resource: 'activities',
    action: 'write',
    title: 'Save Activities',
    description:
      'Save authorized activity proposals using their engine permissions',
  },
  {
    code: 'admin.activity-risk.read',
    resource: 'activity-risk',
    action: 'read',
    title: 'Read activity abuse protection',
    description: 'View activity protection, masked events and simulations',
  },
  {
    code: 'admin.activity-risk.write',
    resource: 'activity-risk',
    action: 'write',
    title: 'Manage activity abuse protection',
    description: 'Change the isolated activity abuse policy and its scope',
  },
  {
    code: 'admin.guest.configure',
    resource: 'guest',
    action: 'configure',
    title: 'Configure Guest Access',
    description: 'Change site guest access and budget settings',
  },
  {
    code: 'admin.promotions.read',
    resource: 'promotions',
    action: 'read',
    title: 'Read Pack Bonus Campaigns',
    description: 'View purchase bonus schedules and budget totals',
  },
  {
    code: 'admin.promotions.pack.write',
    resource: 'promotions',
    action: 'pack.write',
    title: 'Manage Pack Bonus Campaigns',
    description: 'Manage purchase bonus campaigns and budgets',
  },
  {
    code: 'admin.promotions.publish',
    resource: 'promotions',
    action: 'publish',
    title: 'Publish Free Trials',
    description: 'Enable and change running visitor campaigns',
  },
  {
    code: 'admin.promotions.pack.publish',
    resource: 'promotions',
    action: 'pack.publish',
    title: 'Publish Pack Bonuses',
    description: 'Enable credit pack bonus campaigns',
  },
  {
    code: 'admin.promotions.write',
    resource: 'promotions',
    action: 'write',
    title: 'Manage Promotions',
    description: 'Create and change free trial campaigns and budgets',
  },
  {
    code: 'admin.risk.restrict',
    resource: 'risk',
    action: 'restrict',
    title: 'Restrict Guest Access',
    description: 'Apply or remove guest risk restrictions',
  },

  // Categories management
  {
    code: 'admin.categories.read',
    resource: 'categories',
    action: 'read',
    title: 'Read Categories',
    description: 'View category list and details',
  },
  {
    code: 'admin.categories.write',
    resource: 'categories',
    action: 'write',
    title: 'Write Categories',
    description: 'Create and update categories',
  },
  {
    code: 'admin.categories.delete',
    resource: 'categories',
    action: 'delete',
    title: 'Delete Categories',
    description: 'Delete categories',
  },

  // Passwords: dedicated code outside admin.users.* so that wildcard never
  // grants account takeover. Only super_admin (*) holds it by default.
  {
    code: 'admin.passwords.reset',
    resource: 'passwords',
    action: 'reset',
    title: 'Reset Passwords',
    description: "Set another user's sign-in password",
  },

  // Payments management
  {
    code: 'admin.payments.read',
    resource: 'payments',
    action: 'read',
    title: 'Read Payments',
    description: 'View payment list and details',
  },
  {
    code: 'admin.payments.refund',
    resource: 'payments',
    action: 'refund',
    title: 'Refund Payments',
    description:
      'Refund orders through the payment provider and deduct credits',
  },

  {
    code: 'admin.payments.write',
    resource: 'payments',
    action: 'write',
    title: 'Update Payments',
    description: 'Edit permitted order metadata and non-financial states',
  },

  // Subscriptions management
  {
    code: 'admin.subscriptions.read',
    resource: 'subscriptions',
    action: 'read',
    title: 'Read Subscriptions',
    description: 'View subscription list and details',
  },

  // Credits management
  {
    code: 'admin.credits.read',
    resource: 'credits',
    action: 'read',
    title: 'Read Credits',
    description: 'View credit list and details',
  },
  {
    code: 'admin.credits.write',
    resource: 'credits',
    action: 'write',
    title: 'Write Credits',
    description: 'Grant or consume credits',
  },

  // API Keys management
  {
    code: 'admin.apikeys.read',
    resource: 'apikeys',
    action: 'read',
    title: 'Read API Keys',
    description: 'View API key list and details',
  },
  {
    code: 'admin.apikeys.write',
    resource: 'apikeys',
    action: 'write',
    title: 'Write API Keys',
    description: 'Create and update API keys',
  },
  {
    code: 'admin.apikeys.delete',
    resource: 'apikeys',
    action: 'delete',
    title: 'Delete API Keys',
    description: 'Delete API keys',
  },

  // Settings management
  {
    code: 'admin.settings.read',
    resource: 'settings',
    action: 'read',
    title: 'Read Settings',
    description: 'View system settings',
  },
  {
    code: 'admin.settings.write',
    resource: 'settings',
    action: 'write',
    title: 'Write Settings',
    description: 'Update system settings',
  },

  // Roles & Permissions management
  {
    code: 'admin.roles.read',
    resource: 'roles',
    action: 'read',
    title: 'Read Roles',
    description: 'View roles and permissions',
  },
  {
    code: 'admin.roles.write',
    resource: 'roles',
    action: 'write',
    title: 'Write Roles',
    description: 'Create and update roles',
  },
  {
    code: 'admin.roles.delete',
    resource: 'roles',
    action: 'delete',
    title: 'Delete Roles',
    description: 'Delete roles',
  },

  // Permissions management
  {
    code: 'admin.permissions.read',
    resource: 'permissions',
    action: 'read',
    title: 'Read Permissions',
    description: 'View permission list and details',
  },
  {
    code: 'admin.permissions.write',
    resource: 'permissions',
    action: 'write',
    title: 'Write Permissions',
    description: 'Create and update permissions',
  },
  {
    code: 'admin.permissions.delete',
    resource: 'permissions',
    action: 'delete',
    title: 'Delete Permissions',
    description: 'Delete permissions',
  },

  {
    code: 'admin.logs.read',
    resource: 'logs',
    action: 'read',
    title: 'Read system logs',
    description: 'View system events, synchronization and scheduled jobs',
  },
  {
    code: 'admin.logs.audit.read',
    resource: 'logs.audit',
    action: 'read',
    title: 'Read administrative audit logs',
    description: 'View administrative write operations',
  },
  {
    code: 'admin.tasks.read',
    resource: 'tasks',
    action: 'read',
    title: 'Read Tasks',
    description: 'View shared task statistics, runs and details',
  },
  {
    code: 'admin.tasks.rejections',
    resource: 'tasks',
    action: 'rejections',
    title: 'Read Task Rejections',
    description: 'View unaccepted task request diagnostics',
  },
  {
    code: 'admin.tasks.logs',
    resource: 'tasks',
    action: 'logs',
    title: 'Read Task Logs',
    description: 'View task execution events and logs',
  },

  {
    code: 'admin.tasks.content',
    resource: 'tasks',
    action: 'content',
    title: 'View Private Task Content',
    description:
      'View private task prompts and results in a signed-in browser session',
  },

  {
    code: 'admin.invite_codes.read',
    resource: 'invite_codes',
    action: 'read',
    title: 'Read Invite Codes',
    description: 'View invite codes and their usage',
  },
  {
    code: 'admin.invite_codes.write',
    resource: 'invite_codes',
    action: 'write',
    title: 'Write Invite Codes',
    description: 'Create and update invite codes',
  },
  {
    code: 'admin.invite_codes.delete',
    resource: 'invite_codes',
    action: 'delete',
    title: 'Delete Invite Codes',
    description: 'Delete invite codes',
  },
  {
    code: 'admin.tickets.read',
    resource: 'tickets',
    action: 'read',
    title: 'Read Tickets',
    description: 'View support tickets and messages',
  },
  {
    code: 'admin.tickets.write',
    resource: 'tickets',
    action: 'write',
    title: 'Write Tickets',
    description: 'Reply to and update support tickets',
  },

  {
    code: 'admin.rewards.read',
    resource: 'rewards',
    action: 'read',
    title: 'Read rewards',
    description: 'Read credit rewards',
  },
  {
    code: 'admin.rewards.create',
    resource: 'rewards',
    action: 'create',
    title: 'Create rewards',
    description: 'Create credit rewards',
  },
  {
    code: 'admin.rewards.update',
    resource: 'rewards',
    action: 'update',
    title: 'Update rewards',
    description: 'Update credit rewards',
  },
  {
    code: 'admin.rewards.publish',
    resource: 'rewards',
    action: 'publish',
    title: 'Publish rewards',
    description: 'Publish credit rewards',
  },
  {
    code: 'admin.rewards.pause',
    resource: 'rewards',
    action: 'pause',
    title: 'Pause rewards',
    description: 'Pause credit rewards',
  },
  {
    code: 'admin.rewards.end',
    resource: 'rewards',
    action: 'end',
    title: 'End rewards',
    description: 'End credit rewards',
  },
  // Wildcard permission for super admin
  {
    code: '*',
    resource: 'all',
    action: 'all',
    title: 'Super Admin',
    description: 'All permissions (super admin only)',
  },
];

const defaultRoles = [
  {
    name: 'super_admin',
    title: 'Super Admin',
    description: 'Full system access with all permissions',
    status: 'active',
    sort: 1,
    permissions: [
      '*',
      ...(capabilities.siteOps
        ? [
            'admin.ops.read',
            'admin.ops.configure',
            'admin.ops.verify',
            'admin.ops.run',
            'admin.ops.submit',
            'admin.ops.retry',
            'admin.ops.cancel',
            'admin.ops.onboarding.read',
            'admin.ops.onboarding.write',
          ]
        : []),
    ],
  },
  {
    name: 'admin',
    title: 'Admin',
    description: 'Administrator with most permissions',
    status: 'active',
    sort: 2,
    permissions: [
      'admin.access',
      'admin.users.*',
      'admin.posts.*',
      // Explicit: guest-posts.reject refunds, like payments.refund.
      'admin.guest-posts.read',
      'admin.guest-posts.review',
      'admin.categories.*',
      // Explicit, not admin.payments.*: wildcards expand to every payments
      // code at seed time, which would silently hand out refunds (real money).
      // Refunds stay with super_admin or a dedicated role.
      'admin.payments.read',
      'admin.analytics.traffic.read',
      'admin.payments.write',
      'admin.subscriptions.*',
      'admin.credits.*',
      'admin.apikeys.*',
      'admin.settings.read',
      'admin.tasks.read',
    ],
  },
  {
    name: 'editor',
    title: 'Editor',
    description: 'Content editor with limited permissions',
    status: 'active',
    sort: 3,
    permissions: [
      'admin.access',
      'admin.posts.read',
      'admin.posts.write',
      'admin.guest-posts.read',
      'admin.guest-posts.review',
      'admin.categories.read',
      'admin.categories.write',
    ],
  },
  {
    name: 'viewer',
    title: 'Viewer',
    description: 'Read-only access to admin area',
    status: 'active',
    sort: 4,
    permissions: [
      'admin.access',
      'admin.users.read',
      'admin.posts.read',
      'admin.categories.read',
      'admin.payments.read',
      'admin.subscriptions.read',
      'admin.credits.read',
    ],
  },
];

async function initializeRBAC() {
  console.log('Starting RBAC initialization...\n');

  const provider = process.env.DATABASE_PROVIDER || 'sqlite';
  console.log(`Database provider: ${provider}\n`);

  const { db, close } = await createScriptDb();

  try {
    // 1. Create permissions
    console.log('Creating permissions...');
    const createdPermissions: Record<string, string> = {};

    for (const perm of defaultPermissions) {
      const [existing] = await db
        .select()
        .from(schema.permission)
        .where(eq(schema.permission.code, perm.code))
        .limit(1);
      if (existing) {
        createdPermissions[perm.code] = existing.id;
        console.log(`  [skip] ${perm.code}`);
      } else {
        const id = uuidv4();
        await db.insert(schema.permission).values({ id, ...perm });
        createdPermissions[perm.code] = id;
        console.log(`  [new]  ${perm.code}`);
      }
    }

    console.log(`\nPermissions: ${Object.keys(createdPermissions).length}\n`);

    // 2. Create roles and assign permissions
    console.log('Creating roles...');
    const createdRoles: Record<string, string> = {};

    for (const roleData of defaultRoles) {
      const [existingRole] = await db
        .select()
        .from(schema.role)
        .where(eq(schema.role.name, roleData.name))
        .limit(1);

      let roleId: string;
      if (existingRole) {
        roleId = existingRole.id;
        console.log(`  [skip] ${roleData.name}`);
      } else {
        roleId = uuidv4();
        await db.insert(schema.role).values({
          id: roleId,
          name: roleData.name,
          title: roleData.title,
          description: roleData.description,
          status: roleData.status,
          sort: roleData.sort,
        });
        console.log(`  [new]  ${roleData.name}`);
      }
      createdRoles[roleData.name] = roleId;

      // Clear and reassign permissions
      await db
        .delete(schema.rolePermission)
        .where(eq(schema.rolePermission.roleId, roleId));

      for (const permCode of roleData.permissions) {
        if (permCode.endsWith('.*')) {
          const prefix = permCode.slice(0, -2);
          const matchingPerms = Object.entries(createdPermissions)
            .filter(
              ([code]) =>
                code.startsWith(prefix + '.') &&
                !requiresExplicitAdminPermission(code)
            )
            .map(([, id]) => id);
          for (const permId of matchingPerms) {
            await db.insert(schema.rolePermission).values({
              id: uuidv4(),
              roleId,
              permissionId: permId,
            });
          }
        } else {
          const permId = createdPermissions[permCode];
          if (permId) {
            await db.insert(schema.rolePermission).values({
              id: uuidv4(),
              roleId,
              permissionId: permId,
            });
          }
        }
      }
      console.log(
        `         -> assigned ${roleData.permissions.length} permissions`
      );
    }

    console.log(`\nRoles: ${Object.keys(createdRoles).length}\n`);

    // 3. Create admin user and/or assign super_admin role
    const args = process.argv.slice(2);
    const adminEmailArg = args.find((arg) => arg.startsWith('--admin-email='));
    const adminPasswordArg = args.find((arg) =>
      arg.startsWith('--admin-password=')
    );

    if (adminEmailArg) {
      const adminEmail = adminEmailArg.split('=')[1];
      const adminPassword = adminPasswordArg?.split('=')[1];

      let [adminUser] = await db
        .select()
        .from(schema.user)
        .where(eq(schema.user.email, adminEmail))
        .limit(1);

      if (!adminUser && adminPassword) {
        // Create user + account
        console.log(`Creating admin user: ${adminEmail}...`);
        const userId = uuidv4();
        const hashedPassword = await hashPassword(adminPassword);

        await db.insert(schema.user).values({
          id: userId,
          name: 'Admin',
          email: adminEmail,
          emailVerified: true,
        });

        await db.insert(schema.account).values({
          id: uuidv4(),
          accountId: userId,
          providerId: 'credential',
          userId,
          password: hashedPassword,
        });

        [adminUser] = await db
          .select()
          .from(schema.user)
          .where(eq(schema.user.id, userId))
          .limit(1);
        console.log(`  Created: ${adminEmail}`);
      } else if (!adminUser) {
        console.log(`  User not found: ${adminEmail}`);
        console.log(
          '  Add --admin-password=xxx to create the user automatically.'
        );
      }

      if (adminUser) {
        const superAdminRoleId = createdRoles['super_admin'];
        const [existing] = await db
          .select()
          .from(schema.userRole)
          .where(
            and(
              eq(schema.userRole.userId, adminUser.id),
              eq(schema.userRole.roleId, superAdminRoleId)
            )
          )
          .limit(1);

        if (!existing) {
          await db.insert(schema.userRole).values({
            id: uuidv4(),
            userId: adminUser.id,
            roleId: superAdminRoleId,
          });
          console.log(`  Done: ${adminEmail} is now super_admin`);
        } else {
          console.log(`  Already super_admin: ${adminEmail}`);
        }
      }
    } else {
      console.log('To create an admin user, run:');
      console.log(
        '  pnpm rbac:init --admin-email=admin@example.com --admin-password=your-password'
      );
    }

    console.log('\nRBAC initialization complete.');
  } finally {
    await close();
  }
}

initializeRBAC()
  .catch(console.error)
  .finally(() => process.exit(0));
