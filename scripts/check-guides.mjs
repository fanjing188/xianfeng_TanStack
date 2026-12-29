import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';

import {
  checkAgentRules,
  checkGuides,
  checkModuleIndex,
} from './guide-rules.mjs';

const read = (file) => readFileSync(file, 'utf8');
const files = [
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  'UPGRADING.md',
  'CONTRIBUTING.md',
  '.github/ISSUE_TEMPLATE/engine-bug.md',
];
for (const dir of ['docs', '.claude/skills']) {
  for (const name of readdirSync(dir, { recursive: true })) {
    if (name.endsWith('.md')) files.push(dir + '/' + name);
  }
}
assert(
  /^@AGENTS\.md[ \t]*$/m.test(read('CLAUDE.md')),
  'Missing AGENTS.md import'
);
// The working-copy verifier deliberately omits symlinks and Git metadata.
if (existsSync('.git')) {
  for (const dir of ['.agents', '.codex', '.cursor']) {
    assert.equal(
      realpathSync(dir + '/skills'),
      realpathSync('.claude/skills'),
      dir + ' skill entry'
    );
  }
}
checkAgentRules(read('AGENTS.md'));
checkModuleIndex(
  read('docs/architecture.md'),
  readdirSync('src/modules', { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
);
const { links, skills } = checkGuides(
  files.map((f) => [f, read(f)]),
  JSON.parse(read('package.json')).scripts
);
console.log(
  'Checked',
  files.length,
  'guides,',
  skills,
  'skills and',
  links,
  'local links'
);
