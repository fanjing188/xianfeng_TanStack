import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

import { gateCommands, gatePlan } from './gate-plan.mjs';
import { copyWorkingTree } from './working-copy.mjs';

const working = process.argv.includes('--working');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const all = process.argv.includes('--all');
const staged = process.argv.includes('--staged');
if (!all && !staged && !working) throw new Error('Specify --staged or --all');
const files = git('diff', '--cached', '--no-renames', '--name-only', '-z')
  .split('\0')
  .filter(Boolean);
const snapshot = mkdtempSync(join(tmpdir(), 'template-check-'));
try {
  if (working) copyWorkingTree(snapshot);
  else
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
  const suites = working ? process.argv.slice(3) : gatePlan(changes, all);
  if (suites.some((s) => !gatePlan([], true).includes(s)))
    throw new Error('Unknown suite');
  const commands = gateCommands(suites);
  console.log(
    working ? 'Working tree checks:' : 'Index checks:',
    commands.join(' ')
  );
  const env = { ...process.env, DATABASE_PROVIDER: 'sqlite', NODE_ENV: 'test' };
  // Git hooks export the parent repository and index even when a child uses a different cwd.
  for (const key of Object.keys(env))
    if (key.startsWith('GIT_')) delete env[key];
  delete env.ATOMIC_PG_URL;
  delete env.ATOMIC_D1;
  delete env.DATABASE_URL;
  delete env.ENV_FILE;
  const scripts = JSON.parse(
    readFileSync(join(snapshot, 'package.json'), 'utf8')
  ).scripts;
  let compiledMessages = false;
  for (const command of commands) {
    if (!scripts[command]) throw new Error('Missing script: ' + command);
    if (command === 'test:product') {
      execFileSync('pnpm', ['run', command], {
        cwd: snapshot,
        env,
        stdio: 'inherit',
      });
      // Core suites exercise the full template, including APIs disabled by a derived site.
      writeFileSync(
        join(snapshot, 'src/product/site.json'),
        JSON.stringify({ preset: 'legacy', examples: [], overrides: {} })
      );
      continue;
    }
    // Guest checkout tests also resolve the localized payment return URL.
    if (
      !compiledMessages &&
      ['test:admin', 'test:tasks', 'test:traffic'].includes(command)
    ) {
      compiledMessages = true;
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
