import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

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
