import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';

import { adminScopes } from '../src/lib/admin-operations';
import { sitePathAccess } from '../src/product/access';
import { resolveCapabilities } from '../src/product/capabilities';
import type { Tool } from '../src/product/tools';

export interface ArchViolation {
  rule: string;
  file: string;
  message: string;
}

// Legacy allowlists are frozen (shrink-only): new files must follow the layer contract.
const LEGACY_API_DB_ALLOWLIST = new Set([
  'src/routes/api/user/credits.ts',
  'src/routes/api/user/is-email-verified.ts',
  'src/routes/api/user/orders.ts',
  'src/routes/api/user/profile.ts',
  'src/routes/api/user/subscriptions/index.ts',
]);

const LEGACY_UI_FETCH_ALLOWLIST = new Set([
  'src/routes/(auth)/redeem-invite.tsx',
]);

const LEGACY_TRANSACTION_ALLOWLIST = new Set([
  'src/core/db/atomic.ts',
  'src/modules/tickets/service.ts',
  'src/modules/config/service.ts',
]);

const CLIENT_SAFE_MODULE_IMPORTS = new Set([
  '@/modules/config/settings',
  '@/modules/config/settings-test-specs',
  '@/modules/notify/templates',
]);

const ALLOWED_MODULE_DEPS: Record<string, Set<string>> = {
  payment: new Set([
    'config',
    'credits',
    'subscriptions',
    'notify',
    'guest-posts',
  ]),
  'ai-tasks': new Set(['credits']),
  notify: new Set(['config']),
  storage: new Set(['config']),
};

const NON_ENVELOPE_API_ALLOWLIST = new Set([
  'src/routes/api/auth/$.ts',
  'src/routes/api/payment/callback.ts',
  'src/routes/api/storage/guest-input.ts',
  'src/routes/api/admin/agent/execute.ts',
  'src/routes/api/admin/agent/mcp.ts',
  'src/routes/api/admin/agent/openapi.ts',
  'src/routes/api/admin/agent/skill.ts',
]);

const ENVELOPE_HELPERS = new Set([
  'respData',
  'respErr',
  'respOk',
  'respPage',
  'respJson',
  'runAdminRoute',
  'toolError',
  'toolRateLimit',
]);

function normalizePath(file: string) {
  return file.split(sep).join('/');
}

function listCodeFiles(root: string, dir: string): string[] {
  const full = join(root, dir);
  if (!existsSync(full)) return [];
  const entries = readdirSync(full, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const rel = normalizePath(join(dir, entry.name));
    if (entry.isDirectory()) {
      if (rel === 'src/paraglide') continue;
      results.push(...listCodeFiles(root, rel));
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results.sort();
}

function parseSource(file: string, content: string) {
  const kind = file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : file.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS;
  return ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
}

interface ParsedImport {
  specifier: string;
  isTypeOnly: boolean;
}

function getTopLevelImports(sf: ts.SourceFile): ParsedImport[] {
  const imports: ParsedImport[] = [];
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const clause = stmt.importClause;
      let isTypeOnly = Boolean(clause?.isTypeOnly);
      if (
        !isTypeOnly &&
        clause &&
        !clause.name &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly)
      ) {
        isTypeOnly = true;
      }
      imports.push({
        specifier: stmt.moduleSpecifier.text,
        isTypeOnly,
      });
    }
  }
  return imports;
}

function visitAst(node: ts.Node, visitor: (n: ts.Node) => void) {
  visitor(node);
  ts.forEachChild(node, (child) => visitAst(child, visitor));
}

export function checkSourceFile(
  file: string,
  content: string
): ArchViolation[] {
  const rel = normalizePath(file);
  const violations: ArchViolation[] = [];
  const sf = parseSource(rel, content);
  const imports = getTopLevelImports(sf);
  const valueImports = imports.filter((i) => !i.isTypeOnly);

  // 1. Keep API routes thin: disallow direct @/core/db imports in new API routes.
  if (
    rel.startsWith('src/routes/api/') &&
    !rel.split('/').pop()!.startsWith('-') &&
    !LEGACY_API_DB_ALLOWLIST.has(rel)
  ) {
    for (const imp of valueImports) {
      if (
        imp.specifier === '@/core/db' ||
        imp.specifier.startsWith('@/core/db/')
      ) {
        violations.push({
          rule: 'no-api-direct-db',
          file: rel,
          message:
            'API routes should not import @/core/db directly; delegate queries to src/modules/<domain>/service.ts or src/server/<domain>/.',
        });
      }
    }
  }

  // 2. Enforce module isolation: src/modules/<A> must not import src/modules/<B> unless documented.
  const moduleMatch = rel.match(/^src\/modules\/([^/]+)\//);
  if (moduleMatch) {
    const owner = moduleMatch[1];
    const allowed = ALLOWED_MODULE_DEPS[owner];
    for (const imp of valueImports) {
      const targetMatch = imp.specifier.match(/^@\/modules\/([^/]+)(?:\/|$)/);
      if (targetMatch && targetMatch[1] !== owner) {
        const target = targetMatch[1];
        if (!allowed?.has(target)) {
          violations.push({
            rule: 'no-cross-module-import',
            file: rel,
            message: `Module "${owner}" must not import "${target}" directly; put cross-module orchestration in src/server/<domain>/.`,
          });
        }
      }
    }
  }

  // 3. Disallow client UI/pages from value-importing server-only layers.
  const isClientFile =
    !rel.includes('.server.') &&
    (rel.startsWith('src/components/') ||
      rel.startsWith('src/blocks/') ||
      rel.startsWith('src/hooks/') ||
      (rel.startsWith('src/routes/') &&
        !rel.startsWith('src/routes/api/') &&
        rel.endsWith('.tsx')));
  if (isClientFile) {
    for (const imp of valueImports) {
      const s = imp.specifier;
      const isForbiddenDb = s === '@/core/db' || s.startsWith('@/core/db/');
      const isForbiddenServer = s === '@/server' || s.startsWith('@/server/');
      const isForbiddenModule =
        (s === '@/modules' || s.startsWith('@/modules/')) &&
        !CLIENT_SAFE_MODULE_IMPORTS.has(s);
      if (isForbiddenDb || isForbiddenServer || isForbiddenModule) {
        violations.push({
          rule: 'no-client-server-import',
          file: rel,
          message: `Client file must not value-import server module "${s}"; use API routes, route loaders, or createServerFn with dynamic server imports.`,
        });
      }
    }
  }

  // 4. Enforce single AI provider pipeline (prevent bypassing moderation/credits).
  const isAiProviderAllowed =
    rel.startsWith('src/core/ai/') ||
    rel.startsWith('src/server/ai-tasks/') ||
    rel === 'src/modules/config/settings-test.ts';
  if (!isAiProviderAllowed) {
    for (const imp of valueImports) {
      if (
        imp.specifier === '@/core/ai' ||
        imp.specifier.startsWith('@/core/ai/')
      ) {
        violations.push({
          rule: 'no-direct-ai-provider',
          file: rel,
          message:
            'Do not call @/core/ai directly outside src/server/ai-tasks/; route AI generation through src/server/ai-tasks/ to preserve moderation, task tracking, and credit atomicity.',
        });
      }
    }
  }

  // 5 & 6. AST call checks: no .transaction(), no raw fetch() in UI, standard API response envelope.
  let hasTransactionCall = false;
  let hasRawFetch = false;
  let hasEnvelopeHelper = false;
  let hasCreateFileRoute = false;

  visitAst(sf, (node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (
        ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'transaction'
      ) {
        hasTransactionCall = true;
      }
      if (ts.isIdentifier(expr)) {
        if (expr.text === 'fetch') hasRawFetch = true;
        if (expr.text === 'createFileRoute') hasCreateFileRoute = true;
        if (ENVELOPE_HELPERS.has(expr.text)) hasEnvelopeHelper = true;
      }
    }
  });

  if (hasTransactionCall && !LEGACY_TRANSACTION_ALLOWLIST.has(rel)) {
    violations.push({
      rule: 'no-db-transaction',
      file: rel,
      message:
        'Never use db().transaction() (not atomic on D1); use atomic() + guard() from @/core/db/atomic.',
    });
  }

  if (isClientFile && hasRawFetch && !LEGACY_UI_FETCH_ALLOWLIST.has(rel)) {
    violations.push({
      rule: 'no-raw-fetch-in-ui',
      file: rel,
      message:
        'Client components/pages must use TanStack Query + @/lib/api-client (apiGet/apiPost/...) instead of raw fetch().',
    });
  }

  if (
    rel.startsWith('src/routes/api/') &&
    hasCreateFileRoute &&
    !NON_ENVELOPE_API_ALLOWLIST.has(rel) &&
    !hasEnvelopeHelper
  ) {
    violations.push({
      rule: 'api-response-envelope',
      file: rel,
      message:
        'Standard API routes must return responses via respData/respErr/respOk/respPage/respJson, toolError, or runAdminRoute.',
    });
  }

  return violations;
}

export function checkApiAccessCoverage(apiFiles: string[]): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const saasCapabilities = resolveCapabilities({
    preset: 'saas',
    overrides: { trafficAnalytics: true, googleTrafficSync: true },
  });
  const checkedPrefixes = new Set<string>();

  for (const file of apiFiles) {
    const rel = normalizePath(file);
    if (!rel.startsWith('src/routes/api/')) continue;
    const sub = rel.slice('src/routes/api/'.length);
    const segments = sub.split('/');
    if (segments.some((s) => s.startsWith('-'))) continue;
    const top = segments[0].replace(/\.[cm]?[jt]sx?$/, '');
    if (top === 'admin' || top === 'tools') continue;

    // Build concrete probe path (replace $param with sample id, drop /index)
    const cleanSegments = segments
      .map((s) => s.replace(/\.[cm]?[jt]sx?$/, ''))
      .filter((s, idx, arr) => !(idx === arr.length - 1 && s === 'index'))
      .map((s) => (s.startsWith('$') ? 'sample' : s));
    const probePath = '/api/' + cleanSegments.join('/');
    if (checkedPrefixes.has(probePath)) continue;
    checkedPrefixes.add(probePath);

    if (sitePathAccess(probePath, saasCapabilities) !== 'allowed') {
      violations.push({
        rule: 'api-access-gate-coverage',
        file: rel,
        message: `API path "${probePath}" is blocked (404) by sitePathAccess() on non-legacy sites; move tool APIs under /api/tools/* or register the route rule in src/product/access.ts.`,
      });
    }
  }
  return violations;
}

export function checkToolsRegistryParity(
  registeredTools: readonly Tool[],
  toolRouteFiles: Record<string, string>
): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const routeMap = new Map<string, { file: string; source: string }>();

  for (const [file, source] of Object.entries(toolRouteFiles)) {
    const rel = normalizePath(file);
    if (!rel.startsWith('src/routes/tools/')) continue;
    const sub = rel.slice('src/routes/tools/'.length);
    const parts = sub.split('/');
    if (parts.some((p) => p.startsWith('-'))) continue;
    const base = parts[parts.length - 1].replace(/\.[cm]?[jt]sx?$/, '');
    if (base === 'route') continue;
    const routeSegments = parts
      .map((p) => p.replace(/\.[cm]?[jt]sx?$/, ''))
      .filter((p, idx, arr) => !(idx === arr.length - 1 && p === 'index'));
    const toolPath = '/tools/' + routeSegments.join('/');
    routeMap.set(toolPath, { file: rel, source });
  }

  const registeredPaths = new Set<string>();
  for (const tool of registeredTools) {
    registeredPaths.add(tool.path);
    const entry = routeMap.get(tool.path);
    if (!entry) {
      violations.push({
        rule: 'tools-registry-parity',
        file: 'src/product/tools.ts',
        message: `Registered tool "${tool.id}" (${tool.path}) has no matching route file under src/routes/tools/.`,
      });
    } else if (!entry.source.includes('toolHead(')) {
      violations.push({
        rule: 'tools-registry-parity',
        file: entry.file,
        message: `Tool route "${entry.file}" must set head: () => toolHead('${tool.id}') from @/product/head.`,
      });
    }
  }

  for (const [path, { file }] of routeMap) {
    if (!registeredPaths.has(path)) {
      violations.push({
        rule: 'tools-registry-parity',
        file,
        message: `Tool route "${path}" (${file}) is not registered in src/product/tools.ts (productTools or site.json examples).`,
      });
    }
  }

  return violations;
}

export function checkI18nParity(
  enMessages: Record<string, unknown>,
  zhMessages: Record<string, unknown>
): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const enKeys = new Set(Object.keys(enMessages));
  const zhKeys = new Set(Object.keys(zhMessages));

  const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k)).sort();
  const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k)).sort();

  if (missingInZh.length) {
    violations.push({
      rule: 'i18n-keys-parity',
      file: 'messages/zh.json',
      message: `Missing ${missingInZh.length} key(s) present in messages/en.json: ${missingInZh.slice(0, 10).join(', ')}${missingInZh.length > 10 ? ' ...' : ''}`,
    });
  }
  if (missingInEn.length) {
    violations.push({
      rule: 'i18n-keys-parity',
      file: 'messages/en.json',
      message: `Missing ${missingInEn.length} key(s) present in messages/zh.json: ${missingInEn.slice(0, 10).join(', ')}${missingInEn.length > 10 ? ' ...' : ''}`,
    });
  }
  return violations;
}

export function checkAdminPermissionSeeds(
  content: string,
  permissions: readonly string[]
): ArchViolation[] {
  const file = 'scripts/init-rbac.ts';
  const source = parseSource(file, content);
  const seeded = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList
      .declarations) {
      if (
        !ts.isIdentifier(name) ||
        name.text !== 'defaultPermissions' ||
        !initializer ||
        !ts.isArrayLiteralExpression(initializer)
      )
        continue;
      for (const entry of initializer.elements) {
        if (!ts.isObjectLiteralExpression(entry)) continue;
        for (const property of entry.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            (ts.isIdentifier(property.name) ||
              ts.isStringLiteral(property.name)) &&
            property.name.text === 'code' &&
            ts.isStringLiteralLike(property.initializer)
          )
            seeded.add(property.initializer.text);
        }
      }
    }
  }
  return [...new Set(permissions)]
    .filter((code) => !seeded.has(code))
    .map((code) => ({
      rule: 'admin-permission-seed-coverage',
      file,
      message: `Declare ${code} explicitly in defaultPermissions.`,
    }));
}

export function runArchChecks(
  root: string,
  registeredTools: readonly Tool[]
): ArchViolation[] {
  const files = listCodeFiles(root, 'src');
  const violations: ArchViolation[] = [];

  const apiFiles: string[] = [];
  const toolRouteFiles: Record<string, string> = {};

  for (const rel of files) {
    const content = readFileSync(join(root, rel), 'utf8');
    violations.push(...checkSourceFile(rel, content));
    if (rel.startsWith('src/routes/api/')) apiFiles.push(rel);
    if (rel.startsWith('src/routes/tools/')) toolRouteFiles[rel] = content;
  }

  violations.push(...checkApiAccessCoverage(apiFiles));
  violations.push(...checkToolsRegistryParity(registeredTools, toolRouteFiles));
  const seedPath = join(root, 'scripts/init-rbac.ts');
  if (existsSync(seedPath)) {
    violations.push(
      ...checkAdminPermissionSeeds(readFileSync(seedPath, 'utf8'), adminScopes)
    );
  }

  const enPath = join(root, 'messages/en.json');
  const zhPath = join(root, 'messages/zh.json');
  if (existsSync(enPath) && existsSync(zhPath)) {
    violations.push(
      ...checkI18nParity(
        JSON.parse(readFileSync(enPath, 'utf8')),
        JSON.parse(readFileSync(zhPath, 'utf8'))
      )
    );
  }

  return violations;
}
