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
  mkdirSync(join(source, 'src/lib'), { recursive: true });
  copyFileSync(
    'src/lib/capability-dependencies.mjs',
    join(source, 'src/lib/capability-dependencies.mjs')
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [
    'site.mjs',
    'site-create.mjs',
    'site-design.mjs',
    'site-local-dev.mjs',
  ]) {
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
  writeFileSync(join(source, 'DESIGN.md'), '# Template design');
  writeFileSync(join(source, 'src/product/design.css'), ':root {}');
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
  const created = f.run(...args);
  assert.equal(created.status, 0, created.stderr || created.error?.message);
  assert.doesNotMatch(created.stdout + created.stderr, /private test brief/);
  const report = JSON.parse(created.stdout);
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
  assert.doesNotMatch(f.git(target, 'show', 'HEAD'), /private test brief/);
  const design = f.git(target, 'show', 'HEAD:DESIGN.md');
  const designCss = f.git(target, 'show', 'HEAD:src/product/design.css');
  assert.match(design, /^# my-tools 设计规范$/m);
  assert.match(design, /图片压缩、文本统计、AI 图片生成、单位换算/);
  assert.match(designCss, /--primary: #4338ca;/);
  assertDesignContract(design, designCss);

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
      name: 'my-tools',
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

function assertDesignContract(design: string, css: string) {
  for (const heading of ['品牌', '布局', '交互', '约束']) {
    assert.match(design, new RegExp(String.raw`^## ${heading}\n\n[^\s#]`, 'm'));
  }
  assert.match(css, /^@layer base \{/);
  for (const selector of [':root', '.dark']) {
    const block = css
      .split(`${selector}:not([data-theme]) {`)[1]
      ?.split('}')[0];
    assert.ok(block, selector);
    assert.deepEqual(
      [...block.matchAll(/--([a-z-]+):\s*[^;]+;/g)]
        .map((match) => match[1])
        .sort(),
      [
        'background',
        'foreground',
        'primary',
        'primary-foreground',
        'radius',
        'ring',
      ]
    );
  }
}

test('text and unit sites commit distinguishable designs without changing the template', (t) => {
  const f = fixture(t);
  const primaries = [];
  for (const example of ['text', 'unit']) {
    const target = join(f.root, example);
    const name = `${example}-helper`;
    f.success(
      'create',
      '--name',
      name,
      '--dir',
      target,
      '--example',
      example,
      '--no-start'
    );
    const design = f.git(target, 'show', 'HEAD:DESIGN.md');
    const css = f.git(target, 'show', 'HEAD:src/product/design.css');
    assert.match(design, new RegExp(`^# ${name} 设计规范`, 'm'));
    assertDesignContract(design, css);
    primaries.push(css.match(/--primary: ([^;]*);/)?.[1]);
  }
  assert.deepEqual(primaries, ['#92400e', '#115e59']);
  assert.equal(f.git(f.source, 'status', '--porcelain'), '');
});

test('template design tokens preserve the original palette in both modes', (t) => {
  const site = JSON.parse(readFileSync('src/product/site.json', 'utf8'));
  if (site.preset !== 'legacy' || !existsSync('src/product/design.css'))
    return t.skip('Product sites own their palette');
  const globals = readFileSync('src/styles/globals.css', 'utf8');
  const css = readFileSync('src/product/design.css', 'utf8');
  assertDesignContract(readFileSync('DESIGN.md', 'utf8'), css);
  const base = globals.slice(globals.indexOf('@layer base'));
  const legacyLight = base.split(':root {')[1].split('}')[0];
  for (const selector of [':root', '.dark']) {
    const tokenBlock = css
      .split(`${selector}:not([data-theme]) {`)[1]
      .split('}')[0];
    const legacyBlock = base.split(`${selector} {`)[1].split('}')[0];
    for (const [, token, value] of tokenBlock.matchAll(
      /--([a-z-]+):\s*([^;]+);/g
    )) {
      const effective = [legacyBlock, legacyLight]
        .map((block) => block.split(`--${token}: `)[1]?.split(';')[0])
        .find((tokenValue) => tokenValue !== undefined);
      assert.equal(effective, value);
    }
  }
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
  const design = join(target, 'DESIGN.md');
  const css = join(target, 'src/product/design.css');
  const customDesign = readFileSync(design, 'utf8') + '\n编辑保留。\n';
  const customCss = readFileSync(css, 'utf8').replace('#92400e', '#652d0d');
  writeFileSync(design, customDesign);
  writeFileSync(css, customCss);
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
  assert.equal(readFileSync(design, 'utf8'), customDesign);
  assert.equal(readFileSync(css, 'utf8'), customCss);
  assert.equal(f.git(target, 'rev-parse', 'HEAD'), head);
});

test('incomplete product step refuses to overwrite a customized design', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'interrupted');
  f.success('create', '--name', 'interrupted', '--dir', target, '--no-start');
  f.git(target, 'reset', '--soft', 'HEAD^');
  const checkpoint = join(target, '.git/site-create.json');
  const state = JSON.parse(readFileSync(checkpoint, 'utf8'));
  state.completed = ['checkout'];
  writeFileSync(checkpoint, JSON.stringify(state));
  const design = join(target, 'DESIGN.md');
  const custom = '# 自定义设计\n';
  writeFileSync(design, custom);
  const result = f.run('create', '--dir', target, '--resume', '--no-start');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /子站文件已被修改.*DESIGN.md/);
  assert.equal(readFileSync(design, 'utf8'), custom);
  assert.equal(f.git(target, 'rev-parse', 'HEAD'), f.head);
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

test('doctor identifies missing guest tables independently of task tables', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'guest-schema');
  f.success('create', '--name', 'guest-schema', '--dir', target, '--no-start');
  mkdirSync(join(target, 'src/config/db'), { recursive: true });
  const path = join(target, 'src/config/db/schema.ts');
  const current = readFileSync('src/config/db/schema.sqlite.ts', 'utf8');
  const guestTables = [
    'guestSession',
    'guestIdentity',
    'guestVerification',
    'promotionCampaign',
    'promotionUsage',
    'promotionReservation',
    'promotionBudget',
    'riskEvent',
    'riskRule',
  ];
  const stale = guestTables.reduce(
    (schema, name) =>
      schema.replace(`export const ${name} =`, `const ${name} =`),
    current
  );
  writeFileSync(path, stale);
  const result = f.run('doctor', '--dir', target);
  assert.equal(result.status, 1);
  const { checks, ready } = JSON.parse(result.stdout);
  assert.equal(ready, false);
  assert.equal(checks.workingSchema, 'review');
  assert.deepEqual(checks.missingSchemaExports, []);
  assert.deepEqual(checks.missingGuestSchemaExports, guestTables);
  assert.equal(readFileSync(path, 'utf8'), stale);
  writeFileSync(path, current);
  assert.deepEqual(
    f.success('doctor', '--dir', target).checks.missingGuestSchemaExports,
    []
  );
});

test('summary accepts explicit use without examples and hides paths and private fields', (t) => {
  const f = fixture(t);
  const target = join(f.root, 'private-draft');
  mkdirSync(join(target, 'src/product'), { recursive: true });
  const file = join(target, 'src/product/site.json');
  const original = JSON.stringify({ use: ['adminMcp'], name: 'PRIVATE_NAME' });
  writeFileSync(file, original);
  for (const command of ['info', 'doctor']) {
    const result = f.run(command, '--summary', '--dir', target);
    assert.equal(result.status, command === 'doctor' ? 1 : 0, result.stderr);
    assert.match(result.stdout, /adminMcp/);
    assert.doesNotMatch(result.stdout, /PRIVATE_NAME|private-draft/);
  }
  assert.equal(readFileSync(file, 'utf8'), original);
});
