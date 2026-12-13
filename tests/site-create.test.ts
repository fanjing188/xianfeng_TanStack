import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

function fixture(t: TestContext) {
  const isolatedEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
  );
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'site-create-')));
  const source = join(root, 'template');
  const bin = join(root, 'bin');
  mkdirSync(join(source, 'scripts'), { recursive: true });
  mkdirSync(bin);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ['site.mjs', 'site-create.mjs', 'site-local-dev.mjs']) {
    copyFileSync(join('scripts', file), join(source, 'scripts', file));
  }
  writeFileSync(
    join(source, '.gitignore'),
    '.env.*\n!.env.example\n/node_modules/\n'
  );
  writeFileSync(
    join(source, '.env.example'),
    'VITE_APP_URL=http://localhost:3000\nDATABASE_PROVIDER=sqlite\nDATABASE_URL=file:data/local.db\nAUTH_SECRET=\nCONFIG_ENCRYPTION_KEY=\n'
  );
  mkdirSync(join(source, 'src/product'), { recursive: true });
  writeFileSync(join(source, 'src/product/site.json'), '{"preset":"legacy"}\n');
  for (const id of ['ai', 'compress', 'text', 'unit']) {
    const path = join(source, 'examples', id, 'src/routes/tools', id + '.tsx');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, id);
  }

  function git(cwd: string, ...args: string[]) {
    const result = spawnSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd,
        env: {
          ...isolatedEnv,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
        },
        encoding: 'utf8',
      }
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }

  git(source, 'init', '-b', 'main');
  assert.equal(
    realpathSync(git(source, 'rev-parse', '--show-toplevel')),
    source
  );
  git(source, 'add', '.');
  git(
    source,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'template'
  );
  git(
    source,
    'remote',
    'add',
    'origin',
    'https://user:secret@github.com/example/template'
  );
  const head = git(source, 'rev-parse', 'HEAD');
  writeFileSync(
    join(source, '.env.development'),
    'DATABASE_URL=postgresql://never-open\n'
  );
  const installFailure = join(bin, 'fail-install');
  writeFileSync(
    join(bin, 'pnpm'),
    `#!${process.execPath}
const fs = require('node:fs');
const http = require('node:http');
const args = process.argv.slice(2);
if (process.env.DATABASE_URL === 'postgresql://never-open') process.exit(4);
if (args[0] === '--version') {
  console.log('10.0.0');
} else if (args[0] === 'install' && args[1] === '--frozen-lockfile') {
  if (fs.existsSync(${JSON.stringify(installFailure)})) process.exit(5);
  fs.mkdirSync('node_modules', { recursive: true });
} else if (args[0] === 'exec' && args.includes('--strictPort') && args.includes('127.0.0.1')) {
  if (process.env.DATABASE_URL !== '') process.exit(6);
  http.createServer((_, res) => {
    res.setHeader('content-type', 'text/javascript');
    res.end('export {}');
  }).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
} else {
  process.exit(7);
}
`,
    { mode: 0o755 }
  );

  function run(...args: string[]) {
    return spawnSync(
      process.execPath,
      [join(source, 'scripts/site.mjs'), ...args],
      {
        cwd: root,
        env: {
          ...isolatedEnv,
          PATH: `${bin}:${process.env.PATH}`,
          HOME: root,
          DATABASE_URL: 'postgresql://never-open',
        },
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
  }

  function success(...args: string[]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return JSON.parse(result.stdout);
  }

  return { root, source, head, git, run, success, installFailure };
}

test('dry-run chooses presets and changes no files', (t) => {
  const f = fixture(t);
  const result = f.success(
    'create',
    '--name',
    'my-tools',
    '--example',
    'all',
    '--dry-run'
  );
  assert.equal(
    result.directory,
    join(f.root, 'Desktop/Projects/Commercial/my-tools')
  );
  assert.equal(result.preset, 'saas');
  assert.deepEqual(result.examples, ['compress', 'text', 'ai', 'unit']);
  assert.equal(existsSync(join(f.root, 'Desktop')), false);
  assert.equal(
    f.success('create', '--name', 'my-tools', '--example', 'text', '--dry-run')
      .preset,
    'server'
  );
  assert.equal(
    f.success('create', '--name', 'my-tools', '--example', 'unit', '--dry-run')
      .preset,
    'light'
  );
  const conflict = f.run(
    'create',
    '--name',
    'my-tools',
    '--preset',
    'server',
    '--example',
    'ai',
    '--dry-run'
  );
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /saas/);
});

test('creates independent site with Git baseline and private SaaS files', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'new site');
  const brief = join(f.root, 'brief.txt');
  writeFileSync(brief, 'private test brief');
  const args = [
    'create',
    '--name',
    'my-tools',
    '--dir',
    target,
    '--example',
    'all',
    '--brief',
    brief,
    '--no-start',
  ];
  const report = f.success(...args);
  assert.equal(report.preview, null);
  assert.equal(report.templateCommit, f.head);
  assert.equal(f.git(target, 'rev-parse', 'HEAD^'), f.head);
  assert.match(
    f.git(target, 'log', '-1', '--format=%B'),
    new RegExp(`Template-sync: ${f.head}`)
  );
  assert.equal(
    f.git(target, 'remote', 'get-url', 'upstream'),
    'https://github.com/example/template'
  );
  assert.equal(f.git(target, 'remote'), 'upstream');
  assert.match(
    f.git(target, 'remote', 'get-url', '--push', 'upstream'),
    /^disabled:/
  );
  assert.equal(f.git(target, 'status', '--porcelain'), '');
  assert.equal(
    readFileSync(join(target, '.git/PRODUCT-BRIEF.md'), 'utf8'),
    'private test brief'
  );
  assert.equal(
    statSync(join(target, '.git/PRODUCT-BRIEF.md')).mode & 0o777,
    0o600
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(target, 'src/product/site.json'), 'utf8')),
    {
      preset: 'saas',
      examples: ['compress', 'text', 'ai', 'unit'],
      overrides: {},
    }
  );
  for (const name of report.examples) {
    assert.equal(
      readFileSync(join(target, 'src/routes/tools', name + '.tsx'), 'utf8'),
      name
    );
  }
  const envPath = join(target, '.env.development');
  const env = readFileSync(envPath, 'utf8');
  assert.equal(statSync(envPath).mode & 0o777, 0o600);
  assert.match(env, /^DATABASE_URL=file:data\/local.db$/m);
  assert.match(env, /^AUTH_SECRET=[A-Za-z0-9+/]{43}=$/m);
  assert.match(env, /^CONFIG_ENCRYPTION_KEY=[A-Za-z0-9+/]{43}=$/m);
  assert.equal(existsSync(join(target, 'data/local.db')), false);
  assert.equal(f.success('info', '--dir', target).name, 'my-tools');
  assert.equal(f.success('doctor', '--dir', target).checks.dependencies, true);
  assert.equal(f.run(...args).status, 1);
});

test('failure resumes after completed checkout and preserves local edits', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'resumable');
  writeFileSync(f.installFailure, '');
  const result = f.run(
    'create',
    '--name',
    'resumable',
    '--dir',
    target,
    '--example',
    'text',
    '--no-start'
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--resume/);
  const head = f.git(target, 'rev-parse', 'HEAD');
  const env = join(target, '.env.development');
  const local = readFileSync(env, 'utf8') + 'VITE_APP_DESCRIPTION=local\n';
  writeFileSync(env, local);
  assert.doesNotMatch(
    local,
    /^(DATABASE_URL|AUTH_SECRET|CONFIG_ENCRYPTION_KEY)=/m
  );
  assert.equal(
    f.run(
      'create',
      '--dir',
      target,
      '--resume',
      '--example',
      'unit',
      '--no-start'
    ).status,
    1
  );
  rmSync(f.installFailure);
  const report = f.success('create', '--dir', target, '--resume', '--no-start');
  assert.deepEqual(report.completed, [
    'checkout',
    'product',
    'environment',
    'dependencies',
  ]);
  assert.equal(readFileSync(env, 'utf8'), local);
  assert.equal(f.git(target, 'rev-parse', 'HEAD'), head);
});

test('refuses existing, nested, and symlink destinations', (t) => {
  const f = fixture(t);
  const existing = join(f.root, 'existing');
  mkdirSync(existing);
  writeFileSync(join(existing, 'keep'), 'preserve');
  const linked = join(f.root, 'linked');
  symlinkSync(join(f.source, 'src'), linked);
  for (const target of [
    existing,
    linked,
    join(linked, 'new'),
    join(f.source, 'new'),
  ]) {
    const result = f.run(
      'create',
      '--name',
      'unsafe',
      '--dir',
      target,
      '--no-start'
    );
    assert.equal(result.status, 1);
  }
  assert.equal(readFileSync(join(existing, 'keep'), 'utf8'), 'preserve');
});

test('chooses a new loopback port for preview and resumes without duplication', async (t) => {
  const f = fixture(t);
  const target = join(f.root, 'preview');
  const offline = f.success(
    'create',
    '--name',
    'preview',
    '--dir',
    target,
    '--no-start'
  );
  assert.equal(offline.preview, null);
  const env = join(target, '.env.development');
  const current = Number(
    readFileSync(env, 'utf8').match(/127\.0\.0\.1:(\d+)/)?.[1]
  );
  const occupied = createServer();
  await new Promise<void>((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen(current, '127.0.0.1', resolve);
  });
  t.after(() => occupied.close());
  const online = f.success('create', '--dir', target, '--resume');
  t.after(async () => {
    process.kill(-online.preview.pid, 'SIGTERM');
    await delay(100);
  });
  assert.notEqual(online.preview.url, `http://127.0.0.1:${current}`);
  assert.match(
    readFileSync(env, 'utf8'),
    new RegExp(`^VITE_APP_URL=${online.preview.url}$`, 'm')
  );
  assert.deepEqual(
    f.success('create', '--dir', target, '--resume').preview,
    online.preview
  );
});

test('doctor reports stale task schema without modifying local definitions', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'stale');
  f.success('create', '--name', 'stale', '--dir', target, '--no-start');
  mkdirSync(join(target, 'src/config/db'), { recursive: true });
  const path = join(target, 'src/config/db/schema.ts');
  const original = 'export const taskRun = {}\nexport const customTable = {}\n';
  writeFileSync(path, original);
  const result = f.run('doctor', '--dir', target);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ready, false);
  assert.deepEqual(report.checks.missingSchemaExports, [
    'taskEvent',
    'taskRequest',
  ]);
  assert.equal(readFileSync(path, 'utf8'), original);
});
