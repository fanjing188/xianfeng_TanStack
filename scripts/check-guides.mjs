import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;
const rules = read('AGENTS.md');
const navigation = read('docs/README.md');
const commands = '(?:check|test|site|verify|template|design):[\\w:-]+';
const inlineCommand = new RegExp(
  '`pnpm (?:run )?(' + commands + ')(?=`| )',
  'g'
);
const shellCommand = new RegExp(
  '^\\s*pnpm (?:run )?(' + commands + ')(?=\\s|$)',
  'gm'
);
const files = ['AGENTS.md', 'CLAUDE.md', 'README.md', 'UPGRADING.md'];
for (const dir of ['docs', '.claude/skills']) {
  for (const name of readdirSync(dir, { recursive: true })) {
    if (name.endsWith('.md')) files.push(dir + '/' + name);
  }
}
assert(read('CLAUDE.md').includes('@AGENTS.md'), 'Missing AGENTS.md import');
for (const section of [
  '### Shared task lifecycle',
  '### Atomic writes',
  '## Security & Integrity Rules',
  '## Critical Rules',
  '## Database Schema',
])
  assert(rules.includes(section), 'Missing core rules: ' + section);

let links = 0;
let skills = 0;
for (const file of files) {
  const source = read(file);
  if (file.endsWith('/SKILL.md')) {
    const name = basename(dirname(file));
    assert.equal(source.match(/^name: (.+)$/m)?.[1], name, file);
    assert(
      navigation.includes('/.claude/skills/' + name + '/SKILL.md)'),
      'Unlisted skill: ' + name
    );
    skills++;
  }
  const prose = source.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, '');
  for (const [, path] of prose.matchAll(/\]\(([^\s)#?]+)(?:[?#][^)]*)?\)/g)) {
    if (/^(?:[a-z]+:|\/|<|\{)/i.test(path)) continue;
    assert(existsSync(resolve(dirname(file), path)), file + ' → ' + path);
    links++;
  }
  const code = [
    ...source.matchAll(
      /^```(?:bash|sh|shell|zsh)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm
    ),
  ];
  for (const [, command] of [
    ...prose.matchAll(inlineCommand),
    ...code.flatMap(([, block]) => [...block.matchAll(shellCommand)]),
  ]) {
    assert(Object.hasOwn(scripts, command), file + ' → ' + command);
  }
}
console.log(
  'Checked',
  files.length,
  'guides,',
  skills,
  'skills and',
  links,
  'local links'
);
