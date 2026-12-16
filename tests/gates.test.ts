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
import { gatePlan } from '../scripts/gate-plan.mjs';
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
