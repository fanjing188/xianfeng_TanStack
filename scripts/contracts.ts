import assert from 'node:assert/strict';
import { getTableColumns, getTableName, isTable } from 'drizzle-orm';
import ts from 'typescript';

import type { AdminOperation } from '../src/lib/admin-operations';

export function columns(schema: Record<string, unknown>) {
  return Object.entries(schema)
    .flatMap(([name, table]) => {
      if (!isTable(table)) return [];
      return Object.entries(getTableColumns(table)).map(([key, column]) =>
        [
          name,
          getTableName(table),
          key,
          column.name,
          column.notNull,
          column.primary,
          column.isUnique,
        ].join(':')
      );
    })
    .sort();
}

export function checkSchemas(schemas: Record<string, Record<string, unknown>>) {
  const expected = columns(schemas.sqlite);
  assert(expected.length, 'Empty SQLite template');
  for (const [dialect, schema] of Object.entries(schemas)) {
    const actual = columns(schema);
    for (const column of expected)
      assert(
        actual.includes(column),
        dialect + ' missing or changed ' + column
      );
    for (const column of actual)
      assert(expected.includes(column), 'sqlite missing or changed ' + column);
  }
}

const agentRoutes = new Set(
  [
    'accounts',
    'audit',
    'execute',
    'keys',
    'mcp',
    'openapi',
    'operations',
    'skill',
  ].map((name) => 'agent/' + name + '.ts')
);

function tokens(source: string) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source
  );
  const result = [];
  for (
    let token = scanner.scan();
    token !== ts.SyntaxKind.EndOfFileToken;
    token = scanner.scan()
  ) {
    result.push(
      token === ts.SyntaxKind.StringLiteral
        ? JSON.stringify(scanner.getTokenValue())
        : scanner.getTokenText()
    );
  }
  return result;
}

export function checkRoutes(
  files: Record<string, string>,
  operations: AdminOperation[]
) {
  const remaining = new Set(operations);
  assert.equal(
    new Set(operations.map((op) => op.name)).size,
    operations.length,
    'Duplicate operation'
  );
  for (const [file, source] of Object.entries(files)) {
    if (agentRoutes.has(file)) continue;
    const path =
      '/api/admin/' +
      file.replace(/\.[jt]sx?$/, '').replace(/(^|\/)index$/, '$1');
    const apiPath = path.replace(/\/$/, '').replace(/\$(\w+)/g, '{$1}');
    const matches = operations.filter((op) => op.path === apiPath);
    assert(matches.length, file + ': missing admin operation');
    const methods = matches.map((op) => op.method);
    assert.equal(
      new Set(methods).size,
      methods.length,
      file + ': duplicate method'
    );
    const handlers = matches
      .sort(
        (a, b) =>
          source.indexOf(a.method + ':') - source.indexOf(b.method + ':')
      )
      .map((op) => {
        assert(
          (op.path === '/api/admin/activity-types' &&
            ['activity_types_read', 'activity_types_write'].includes(op.name) &&
            op.permission === 'admin.access') ||
            /^admin(?:\.[a-z0-9_-]+){2,}$/.test(op.permission),
          op.name + ': expected explicit permission'
        );
        assert(remaining.delete(op), file + ': duplicate route');
        return (
          op.method +
          ': (context) => runAdminRoute(' +
          JSON.stringify(op.name) +
          ', context),'
        );
      });
    const expected = `import { createFileRoute } from '@tanstack/react-router';
      import { runAdminRoute } from '@/server/admin/execute';
      export const Route = createFileRoute(${JSON.stringify(path)})({
        server: { handlers: { ${handlers.join(' ')} }, },
      });`;
    assert.deepEqual(
      tokens(source),
      tokens(expected),
      file + ': use the standard runAdminRoute wrapper and matching operation'
    );
  }
  assert.equal(
    remaining.size,
    0,
    'Missing routes: ' + [...remaining].map((op) => op.name).join(', ')
  );
}
