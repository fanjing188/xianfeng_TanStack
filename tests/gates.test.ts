import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  checkAdminPermissionSeeds,
  checkApiAccessCoverage,
  checkI18nParity,
  checkSourceFile,
  checkToolsRegistryParity,
} from '../scripts/arch';
import { checkRoutes, checkSchemas } from '../scripts/contracts';
import {
  gateCommands,
  gateEnvironment,
  gatePlan,
} from '../scripts/gate-plan.mjs';
import * as sqlite from '../src/config/db/schema.sqlite';
import { adminOperations } from '../src/lib/admin-operations';

test('combine task, settlement and authorization suites for a site-specific API', () => {
  const plan = gatePlan([
    {
      file: 'src/routes/api/export.ts',
      source: 'beginTaskRequest planConsume permission',
    },
  ]);
  assert.deepEqual(
    new Set(plan),
    new Set(['tasks', 'payment', 'atomic', 'admin'])
  );
  assert.deepEqual(gatePlan([{ file: 'docs/README.md', source: '' }]), []);
});
test('schema changes select the full suite even on deletion', () => {
  assert.deepEqual(
    gatePlan([{ file: 'src/config/db/schema.mysql.ts', source: '' }]),
    gatePlan([], true)
  );
});
test('schema drift names the missing table', () => {
  const { inviteCode, ...mysql } = sqlite;
  assert.throws(
    () => checkSchemas({ sqlite, mysql }),
    /mysql missing or changed inviteCode/
  );
});
const route = readFileSync('src/routes/api/admin/tasks.ts', 'utf8');
const operation = adminOperations.find((op) => op.name === 'tasks_list')!;
test('reject missing, wildcard or unregistered admin permissions', () => {
  for (const permission of ['admin.*', 'admin.tasks.*', '']) {
    assert.throws(
      () => checkRoutes({ 'tasks.ts': route }, [{ ...operation, permission }]),
      /explicit permission/
    );
  }
  assert.throws(
    () => checkRoutes({ 'tasks.ts': route }, []),
    /missing admin operation/
  );
});
test('a comment cannot stand in for an authorized operation', () => {
  const direct = route.replace(
    "runAdminRoute('tasks_list', context)",
    "true /* runAdminRoute('tasks_list', context) */"
  );
  assert.throws(
    () => checkRoutes({ 'tasks.ts': direct }, [operation]),
    /standard runAdminRoute/
  );
  assert.throws(() => checkRoutes({}, [operation]), /Missing routes/);
});

test('every admin operation needs a permission declared in the seed array', () => {
  const seed = readFileSync('scripts/init-rbac.ts', 'utf8');
  const permissions = adminOperations.map(({ permission }) => permission);
  assert.deepEqual(checkAdminPermissionSeeds(seed, permissions), []);
  const brokenSeed = seed.replace(
    "code: 'admin.guest.configure'",
    "code: 'admin.guest.*' /* code: 'admin.guest.configure' */"
  );
  const missing = checkAdminPermissionSeeds(brokenSeed, permissions);
  assert.deepEqual(
    missing.map(({ rule }) => rule),
    ['admin-permission-seed-coverage']
  );
  assert.match(missing[0].message, /admin\.guest\.configure/);
});

test('guest API no longer has a direct database exemption', () => {
  const file = 'src/routes/api/guest.ts';
  const route = readFileSync(file, 'utf8');
  assert.deepEqual(checkSourceFile(file, route), []);
  assert.ok(
    checkSourceFile(file, "import { db } from '@/core/db';\n" + route).some(
      ({ rule }) => rule === 'no-api-direct-db'
    )
  );
});

test('arch gate blocks direct db, cross-module imports, raw fetch, transaction, and direct ai calls', () => {
  const apiDb = checkSourceFile(
    'src/routes/api/projects.ts',
    `import { createFileRoute } from '@tanstack/react-router';
     import { db } from '@/core/db';
     import { respData } from '@/lib/resp';
     export const Route = createFileRoute('/api/projects')({ server: { handlers: { GET: () => respData(db()) } } });`
  );
  assert.ok(apiDb.some((v) => v.rule === 'no-api-direct-db'));

  const crossMod = checkSourceFile(
    'src/modules/tickets/service.ts',
    `import { grant } from '@/modules/credits/service'; export const x = grant;`
  );
  assert.ok(crossMod.some((v) => v.rule === 'no-cross-module-import'));

  const clientLeak = checkSourceFile(
    'src/components/demo.tsx',
    `import { list } from '@/modules/posts/service';
     export function Demo() { fetch('/api/posts'); return list(); }`
  );
  assert.ok(clientLeak.some((v) => v.rule === 'no-client-server-import'));
  assert.ok(clientLeak.some((v) => v.rule === 'no-raw-fetch-in-ui'));

  const typeOnlyClient = checkSourceFile(
    'src/components/demo.tsx',
    `import type { ModeratedTaskView } from '@/server/ai-tasks/moderation';
     export type View = ModeratedTaskView;`
  );
  assert.equal(typeOnlyClient.length, 0);

  const txAndAi = checkSourceFile(
    'src/modules/projects/service.ts',
    `import { APIMartProvider } from '@/core/ai/apimart';
     export async function run(d: any) { return d.transaction(() => new APIMartProvider({} as any)); }`
  );
  assert.ok(txAndAi.some((v) => v.rule === 'no-db-transaction'));
  assert.ok(txAndAi.some((v) => v.rule === 'no-direct-ai-provider'));
});

test('arch gate enforces API access gate, tools parity, and i18n parity', () => {
  const blockedApi = checkApiAccessCoverage(['src/routes/api/projects.ts']);
  assert.ok(blockedApi.some((v) => v.rule === 'api-access-gate-coverage'));
  assert.equal(
    checkApiAccessCoverage([
      'src/routes/api/tools/demo.ts',
      'src/routes/api/guest.ts',
    ]).length,
    0
  );

  const toolParity = checkToolsRegistryParity(
    [
      {
        id: 'resize',
        path: '/tools/resize',
        category: 'image',
        execution: 'browser',
        requires: [],
        public: true,
        indexable: true,
        en: { title: 'Resize', description: 'Resize images' },
        zh: { title: '缩放', description: '缩放图片' },
      },
    ],
    {
      'src/routes/tools/unregistered.tsx': 'export const x = 1;',
    }
  );
  assert.equal(
    toolParity.filter((v) => v.rule === 'tools-registry-parity').length,
    2
  );

  const i18n = checkI18nParity({ a: '1', b: '2' }, { a: '一', c: '三' });
  assert.equal(i18n.length, 2);
});

test('guest and promotion changes trigger the tasks/guest-access test suite', () => {
  for (const file of [
    'src/server/guest/identity.ts',
    'src/core/guest-ledger.ts',
    'src/routes/api/guest.ts',
    'src/hooks/use-visitor.ts',
  ]) {
    assert.deepEqual(
      new Set(gatePlan([{ file, source: '' }])),
      new Set(['tasks', 'admin', 'payment', 'atomic'])
    );
  }
});

test('activity paths select activity and settlement suites even on deletion', () => {
  for (const [file, admin] of [
    ['src/config/activity-engines.ts', true],
    ['src/core/activity-types.ts', true],
    ['src/core/activity-risk-policy.ts', true],
    ['src/server/guest/activity-risk.ts', true],
    ['src/modules/rewards/policy.ts', false],
    ['src/routes/api/rewards/claim.ts', false],
    ['src/routes/admin/-signup-bonus.tsx', true],
    ['tests/signup-window.test.ts', false],
    ['tests/rewards-policy.test.ts', false],
    ['src/modules/payment/pack-promos.ts', false],
    ['src/routes/api/payment/pack-offers.ts', false],
    ['src/routes/api/admin/pack-promos.ts', true],
  ] as const) {
    const plan = gatePlan([{ file, source: '' }]);
    for (const suite of ['activities', 'payment', 'atomic']) {
      assert.ok(plan.includes(suite), `${file} needs ${suite}`);
    }
    assert.equal(plan.includes('admin'), admin, file);
  }
});

test('shared files also select activity suites from added or removed activity code', () => {
  for (const source of [
    '+ const engine = getActivityEngine(key);',
    '+ validate(activityTypeId);',
    '- await authorizeActivityRisk(input);',
    '+ return claimReward(request);',
    '- const startsAt = config.initial_credits_start;',
    '+ const terms = await resolvePackCheckoutTerms(input);',
    "- code: 'admin.promotions.pack.write',",
  ]) {
    const plan = gatePlan([{ file: 'src/product/custom.ts', source }]);
    for (const suite of ['activities', 'payment', 'atomic']) {
      assert.ok(plan.includes(suite), `${source} needs ${suite}`);
    }
    if (/admin\.|activity(?:engine|type|risk)/i.test(source))
      assert.ok(plan.includes('admin'), source);
  }
});

test('Google traffic paths select both traffic suites even on deletion', () => {
  for (const [file, admin] of [
    ['src/server/traffic/google-connection.ts', true],
    ['src/server/traffic/google-sync.ts', false],
    ['src/server/traffic/ga-report.ts', false],
    ['src/server/traffic/search-console-dates.ts', false],
    ['src/modules/traffic/sync-storage.ts', false],
    ['src/routes/api/traffic-google/callback.ts', true],
    ['src/routes/api/admin/analytics/traffic/google/search.ts', true],
    ['src/routes/admin/-traffic-connections.tsx', true],
    ['scripts/bootstrap-google-sync.ts', true],
    ['tests/rbac-google-sync-bootstrap.test.ts', true],
    ['tests/traffic-ga.test.ts', false],
  ] as const) {
    const plan = gatePlan([{ file, source: '' }]);
    assert.ok(plan.includes('traffic'), file);
    assert.ok(plan.includes('traffic:google'), file);
    assert.equal(plan.includes('admin'), admin, file);
  }
});

test('shared files also select Google traffic suites from added or removed Google traffic code', () => {
  for (const source of [
    '+ startGoogleSyncScheduler();',
    '- if (capabilities.googleTrafficSync) start();',
    "- key: 'traffic_google_sync',",
    "- code: 'admin.analytics.traffic.google.configure',",
    '+ enforce(TRAFFIC_GOOGLE_SYNC_PERMISSION);',
  ]) {
    const plan = gatePlan([{ file: 'src/product/custom.ts', source }]);
    assert.ok(plan.includes('traffic'), source);
    assert.ok(plan.includes('traffic:google'), source);
    if (/admin\.|PERMISSION/.test(source)) {
      assert.ok(plan.includes('admin'), source);
    }
  }
});

test('crawler activity and Google sign-in do not select the new feature suites', () => {
  for (const { file, suites } of [
    { file: 'src/lib/crawler-activity.ts', suites: [] },
    { file: 'tests/crawler-activity.test.ts', suites: [] },
    { file: 'src/routes/admin/-crawler-activity.tsx', suites: ['admin'] },
    { file: 'src/components/google-one-tap.tsx', suites: [] },
    { file: 'src/core/auth/index.ts', suites: ['admin'] },
    { file: 'src/server/traffic/googlebot-verifier.ts', suites: ['traffic'] },
    { file: 'tests/googlebot-verifier.test.ts', suites: [] },
  ]) {
    const source = readFileSync(file, 'utf8');
    const plan = gatePlan([{ file, source: '' }]);
    assert.deepEqual(plan, suites, file);
    const withSource = gatePlan([{ file, source }]);
    for (const suite of ['activities', 'traffic:google']) {
      assert.ok(!withSource.includes(suite), file);
    }
  }
  assert.deepEqual(
    gatePlan([
      {
        file: 'src/core/auth/index.ts',
        source: '+ socialProviders.google = { clientId, clientSecret };',
      },
    ]),
    ['admin']
  );
});

test('snapshot gates isolate activity and atomic database settings without changing the parent', () => {
  const parent = Object.freeze({
    PATH: '/local/bin',
    NODE_ENV: 'development',
    GIT_INDEX_FILE: 'parent-index',
    GIT_DIR: 'parent-repo',
    DATABASE_PROVIDER: 'postgresql',
    DATABASE_URL: 'parent-db',
    ENV_FILE: 'parent-env',
    ACTIVITY_TEST_PG_URL: 'activity-test-db',
    ATOMIC_PG_URL: 'atomic-test-db',
    ATOMIC_D1: '1',
  });
  assert.deepEqual(gateEnvironment(parent), {
    PATH: parent.PATH,
    NODE_ENV: 'test',
    DATABASE_PROVIDER: 'sqlite',
  });
});

test('full gates cover all default suites and keep D1 and PostgreSQL opt-in', () => {
  const commands = gateCommands(gatePlan([], true));
  for (const suite of [
    'activities',
    'admin',
    'ai',
    'atomic',
    'gates',
    'guest-posts',
    'moderation',
    'payment',
    'product',
    'tasks',
    'traffic',
    'traffic:google',
  ]) {
    assert.equal(commands.filter((name) => name === `test:${suite}`).length, 1);
  }
  assert.ok(!commands.includes('test:atomic:d1'));
  assert.ok(!commands.includes('test:atomic:pg'));
});

test('server build retains all database drivers and local D1 test tooling', () => {
  const { scripts, devDependencies } = JSON.parse(
    readFileSync('package.json', 'utf8')
  );
  for (const key of ['precf:build', 'cf:build', 'cf:deploy'])
    assert(!Object.hasOwn(scripts, key));
  assert(devDependencies.wrangler && scripts['test:atomic:d1']);
  assert.doesNotMatch(
    readFileSync('vite.config.ts', 'utf8'),
    /driver-stub|isCloudflareBuild/
  );
  for (const command of [
    'template:preflight',
    'template:report',
    'verify:performance',
  ])
    assert(scripts[command]);
});
