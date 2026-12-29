import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('../scripts/template.mjs', import.meta.url)
);

function fixture(t: TestContext) {
  const isolatedEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
  );
  const cwd = mkdtempSync(join(tmpdir(), 'template-preview-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...isolatedEnv,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Template Test',
    GIT_AUTHOR_EMAIL: 'template@example.test',
    GIT_COMMITTER_NAME: 'Template Test',
    GIT_COMMITTER_EMAIL: 'template@example.test',
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd,
      env,
      encoding: 'utf8',
    });
  const write = (file: string, value: string) => {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  const commit = (subject: string, trailer?: string) => {
    git('add', '.');
    git('commit', '-qm', subject, ...(trailer ? ['-m', trailer] : []));
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'site');
  write('shared.ts', 'base');
  write('dirty.ts', 'base');
  const baseline = commit('Template baseline');
  git('switch', '-qc', 'template-next');
  write('shared.ts', 'template change');
  write('dirty.ts', 'template change');
  write('local-only.ts', 'template adds path');
  write('src/config/db/schema.sqlite.ts', 'SENSITIVE_SCHEMA_VALUE');
  write('src/routes/api/admin/tasks.ts', 'permission change');
  write('.env.example', 'KEY=SENSITIVE_CONFIG_VALUE');
  const upstream = commit('Template update');
  git('update-ref', 'refs/remotes/upstream/stable', upstream);
  git(
    'symbolic-ref',
    'refs/remotes/upstream/HEAD',
    'refs/remotes/upstream/stable'
  );
  git('switch', '-q', 'site');

  return { cwd, git, cli, write, commit, baseline, upstream };
}

test('reports the locally tracked template and latest first-parent sync trailer', (t) => {
  const { cli, git, commit, write, baseline, upstream } = fixture(t);
  write('site.md', 'site');
  commit('Site initialization', `Template-sync: ${baseline}`);
  git('switch', '-qc', 'side');
  write('side.md', 'side');
  commit(
    'Feature commit with a misleading marker',
    `Template-sync: ${upstream}`
  );
  git('switch', '-q', 'site');
  git('merge', '-q', '--no-ff', 'side', '-m', 'Integrate feature');

  const result = cli('status');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /refs\/remotes\/upstream\/stable/);
  assert.ok(result.stdout.includes(`Template-sync 基线: ${baseline}`));
  assert.match(result.stdout, /已在本地的模板后续提交: 1/);
  assert.doesNotMatch(result.stdout, /模板变更路径/);
});

test('diff lists committed, staged and untracked overlap without reading file values or changing Git state', (t) => {
  const { cli, cwd, git, commit, write, baseline } = fixture(t);
  write('shared.ts', 'site customization');
  commit('Customize site', `Template-sync: ${baseline}`);
  write('dirty.ts', 'staged customization');
  git('add', 'dirty.ts');
  write('dirty.ts', 'local edit after staging');
  write('local-only.ts', 'untracked');
  const before = git('status', '--porcelain=v1');
  const refs = git('show-ref');
  const index = readFileSync(join(cwd, '.git', 'index'));
  const head = git('rev-parse', 'HEAD');

  const result = cli('diff', '--ref', 'template-next');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /潜在冲突路径 \(3\)/);
  assert.match(result.stdout, /"dirty\.ts"\n"local-only\.ts"\n"shared\.ts"/);
  for (const heading of ['数据库和迁移', '权限', '环境和配置', '测试']) {
    assert.match(result.stdout, new RegExp(heading));
  }
  assert.doesNotMatch(result.stdout, /SENSITIVE_|local edit after staging/);
  assert.deepEqual(readFileSync(join(cwd, '.git', 'index')), index);
  assert.equal(git('status', '--porcelain=v1'), before);
  assert.equal(git('show-ref'), refs);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(
    readFileSync(join(cwd, 'dirty.ts'), 'utf8'),
    'local edit after staging'
  );
});

test('missing local inputs stay unknown and cannot produce an upgrade diff', (t) => {
  const { cli, git } = fixture(t);
  git('symbolic-ref', '--delete', 'refs/remotes/upstream/HEAD');
  const status = cli('status');
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, /refs\/remotes\/upstream\/main.*UNKNOWN/);
  assert.match(status.stdout, /Template-sync 基线: UNKNOWN/);

  const diff = cli('diff');
  assert.equal(diff.status, 1);
  assert.doesNotMatch(diff.stdout, /模板变更路径/);
});

test('refuses a target before the baseline and a newer unusable trailer', (t) => {
  const { cli, write, commit, baseline, upstream } = fixture(t);
  write('site.md', 'site');
  commit('Sync latest', `Template-sync: ${upstream}`);
  const oldRef = cli('diff', '--ref', baseline);
  assert.equal(oldRef.status, 1);
  assert.match(oldRef.stdout, /无法证明基线是目标的祖先/);

  write('site.md', 'new site');
  commit(
    'Sync entry with a missing object',
    `Template-sync: ${'1'.repeat(40)}`
  );
  const missing = cli('diff');
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /提交在本地不可用/);
  assert.doesNotMatch(missing.stdout, /模板变更路径/);
});

test('reports zero changes at the baseline and rejects malformed arguments', (t) => {
  const { cli, write, commit, baseline } = fixture(t);
  write('site.md', 'site');
  commit('First sync', `Template-sync: ${baseline}`);
  const current = cli('diff', '--ref', baseline);
  assert.equal(current.status, 0, current.stderr);
  assert.match(current.stdout, /模板变更路径 \(0\)/);
  const invalid = cli('diff', '--ref');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /用法/);
});

test('preflight detects moved declarations and local callers without changing the checkout', (t) => {
  const { git, write, cli, commit, baseline } = fixture(t);
  git('switch', '-q', 'template-next');
  write('src/product/pricing.ts', 'new catalog');
  write('src/lib/site-access.ts', 'new rules');
  const target = commit('Move declarations');
  git('switch', '-q', 'site');
  write('src/config/pricing.ts', 'PRIVATE_PLAN');
  commit('site', 'Template-sync: ' + baseline);
  const run = () => cli('preflight', '--ref', target);
  write('src/product/custom.ts', "import {sitePathAccess} from './access'");
  const before = git('status', '--porcelain');
  const result = run();
  assert.equal(result.status, 2, result.stderr);
  assert.match(
    result.stdout,
    /src\/config\/pricing.ts → src\/product\/pricing.ts/
  );
  assert.match(result.stdout, /旧引用 "src\/product\/custom.ts"/);
  assert.doesNotMatch(result.stdout, /PRIVATE_PLAN/);
  assert.equal(before, git('status', '--porcelain'));
  assert.equal(cli('preflight', '--ref', baseline).status, 0);
  assert.equal(cli('preflight', '--ref', 'missing').status, 1);
});

test('report only emits allowlisted environment and resolved flags', (t) => {
  const { write, cli, commit, baseline } = fixture(t);
  write(
    'src/product/site.json',
    JSON.stringify({ use: ['adminMcp'], name: 'PRIVATE_SITE' })
  );
  write('.env', 'PRIVATE_ENV');
  const head = commit('site', 'Template-sync: ' + baseline);
  const result = cli('report');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(baseline));
  assert.match(result.stdout, /adminMcp/);
  assert.doesNotMatch(
    result.stdout + result.stderr,
    new RegExp('PRIVATE_|' + head)
  );
  write('src/product/site.json', '{"use":["PRIVATE_SECRET"]}');
  assert.doesNotMatch(cli('report').stdout, /PRIVATE_SECRET/);
});
