import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { gatePlan } from './gate-plan.mjs';

const mode = process.argv[2];
if (!['fast', 'product', 'ui', 'full'].includes(mode))
  throw new Error('Expected fast, product, ui or full');
const started = Date.now();
const steps = [];
let passed = false;
const measure = async (command, fn) => {
  const begin = Date.now();
  const step = { command, passed: false };
  steps.push(step);
  try {
    await fn();
    step.passed = true;
  } finally {
    step.ms = Date.now() - begin;
  }
};
const run = (...args) =>
  measure(['pnpm', ...args].join(' '), () =>
    execFileSync('pnpm', args, { stdio: 'inherit' })
  );
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
try {
  if (mode === 'product') {
    await run('check:guides');
    await run('check:arch');
    await run('design:check');
    await run('test:product');
  }
  if (mode === 'fast' || mode === 'full') {
    const files = new Set([
      ...git('diff', 'HEAD', '--name-only', '--no-renames', '-z').split('\0'),
      ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
    ]);
    const changes = [...files].filter(Boolean).map((file) => ({
      file,
      source:
        /^(src|scripts|tests)\//.test(file) && existsSync(file)
          ? git('diff', 'HEAD', '--', file) + readFileSync(file, 'utf8')
          : '',
    }));
    const suites = gatePlan(changes, mode === 'full');
    console.log('Working tree checks:', suites);
    await measure('working-tree gates ' + suites.join(' '), () =>
      execFileSync(
        process.execPath,
        ['scripts/check-gates.mjs', '--working', ...suites],
        { stdio: 'inherit' }
      )
    );
  }
  if (mode === 'full') {
    await run('build');
    await run('exec', 'tsc', '--noEmit');
  }
  if (mode === 'ui' || mode === 'full' || mode === 'product') {
    const { verifyBrowser } = await import('./verify-browser.mjs');
    await measure('Playwright', () => verifyBrowser(mode));
  }
  passed = true;
} finally {
  mkdirSync('.verify', { recursive: true });
  writeFileSync(
    '.verify/' + mode + '.json',
    JSON.stringify({ mode, passed, ms: Date.now() - started, steps }, null, 2)
  );
}
