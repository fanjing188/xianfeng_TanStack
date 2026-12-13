import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

import { gatePlan } from './gate-plan.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const all = process.argv.includes('--all');
const staged = process.argv.includes('--staged');
if (!all && !staged) throw new Error('Specify --staged or --all');
const files = git('diff', '--cached', '--no-renames', '--name-only', '-z')
  .split('\0')
  .filter(Boolean);
const snapshot = mkdtempSync(join(tmpdir(), 'template-check-'));
try {
  execFileSync('git', [
    'checkout-index',
    '--all',
    '--prefix=' + snapshot + sep,
  ]);
  symlinkSync(
    resolve('node_modules'),
    join(snapshot, 'node_modules'),
    'junction'
  );
  copyFileSync(
    join(snapshot, 'src/config/db/schema.sqlite.ts'),
    join(snapshot, 'src/config/db/schema.ts')
  );
  const changes = files.map((file) => {
    const source = /^(src|scripts|tests)\/.*\.[cm]?[jt]sx?$/.test(file)
      ? git(
          'diff',
          '--cached',
          '--no-renames',
          '--no-ext-diff',
          '--unified=0',
          '--',
          file
        )
      : '';
    return { file, source };
  });
  const suites = gatePlan(changes, all);
  const commands = [
    'check:guides',
    'check:tasks',
    'check:contracts',
    'test:gates',
    ...suites.map((name) => 'test:' + name),
  ];
  console.log('Index checks:', commands.join(' '));
  const env = { ...process.env, DATABASE_PROVIDER: 'sqlite', NODE_ENV: 'test' };
  delete env.ATOMIC_PG_URL;
  delete env.ATOMIC_D1;
  delete env.DATABASE_URL;
  delete env.ENV_FILE;
  const scripts = JSON.parse(
    readFileSync(join(snapshot, 'package.json'), 'utf8')
  ).scripts;
  for (const command of commands) {
    if (!scripts[command]) throw new Error('Missing script: ' + command);
    if (command === 'test:admin') {
      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          "import { compile } from '@inlang/paraglide-js'; import { paraglideOptions } from './paraglide.config.ts'; await compile(paraglideOptions);",
        ],
        { cwd: snapshot, env, stdio: 'inherit' }
      );
    }
    execFileSync('pnpm', ['run', command], {
      cwd: snapshot,
      env,
      stdio: 'inherit',
    });
  }
} finally {
  rmSync(snapshot, { recursive: true, force: true });
}
