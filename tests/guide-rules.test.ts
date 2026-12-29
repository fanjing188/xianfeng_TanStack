import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  checkAgentRules,
  checkGuides,
  checkModuleIndex,
  endMarker,
  maxBytes,
} from '../scripts/guide-rules.mjs';

const source = readFileSync('AGENTS.md', 'utf8');
const rules = [...source.matchAll(/^#{2,3} .*?RULE-(\d\d)\b.*$/gm)];
test('all 18 sections contain real obligations, not links, examples or comments', () => {
  checkAgentRules(source);
  assert.equal(rules.length, 18);
  for (const [n, rule] of rules.entries()) {
    const start = rule.index! + rule[0].length;
    const end = rules[n + 1]?.index ?? source.indexOf(endMarker);
    const original = source.slice(start, end);
    const stripped =
      source.slice(0, start) +
      '\n[See guide](docs/README.md)\n\n<!-- ' +
      original +
      ' -->\n\n```md\n' +
      original +
      '\n```\n' +
      source.slice(end);
    assert.throws(
      () => checkAgentRules(stripped),
      new RegExp('RULE-' + rule[1])
    );
    assert.throws(() =>
      checkAgentRules(source.slice(0, rule.index) + source.slice(end))
    );
  }
});
test('end marker, UTF-8 budget and priority order matter', () => {
  assert.throws(() => checkAgentRules(source.split(endMarker)[0]), /marker/);
  assert.throws(() => checkAgentRules(source + endMarker), /marker/);
  assert.throws(
    () => checkAgentRules(source.replace(endMarker, '```\n' + endMarker)),
    /marker/
  );
  const padding = '测'.repeat(
    Math.ceil((maxBytes - Buffer.byteLength(source) + 1) / 3)
  );
  assert.throws(
    () =>
      checkAgentRules(source.replace(endMarker, padding + '\n' + endMarker)),
    /24 KiB/
  );
  assert.throws(
    () =>
      checkAgentRules(
        source.replace('## Critical Rules', '## Appendix\n\n## Critical Rules')
      ),
    /first|Invalid core|recovery/
  );
  checkAgentRules(
    source.replace('## Critical Rules', '\n## Critical Rules\n\n普通说明。')
  );
});
for (const [before, after] of [
  ['adminMcp', 'remote'],
  ['productPathAllowed', 'siteHook'],
  ['不得覆盖', '允许覆盖'],
  ['权限上限', '相关条件'],
  ['db().transaction()', 'ORM 方法'],
  ['Playwright', '目测'],
  ['planDeductForRefund', 'refund'],
  ['禁止绕过任务工作流', '可以绕过任务工作流'],
  ['禁止跨模块', '允许跨模块'],
  ['写入之间禁止读取', '写入之间允许读取'],
  ['唯一键', '普通索引'],
  ['商户', '来源'],
  ['beyondCeiling', 'check'],
  ['真实审核', '相关验证'],
  ['提交前必须', '提交前可以'],
  ['禁止强删', '可以强删'],
]) {
  test('detect weakened rule: ' + before, () => {
    assert.ok(source.includes(before));
    assert.throws(
      () => checkAgentRules(source.replaceAll(before, after)),
      /RULE-/
    );
  });
}
test('local links, Chinese and repeated anchors, fenced examples and pnpm commands', () => {
  const check = (text: string) =>
    checkGuides(
      [
        ['docs/nav.md', text],
        ['docs/page.md', '## 站点、操作\n\n## Hello World\n\n## Hello World'],
      ],
      { 'db:setup': 'cmd' }
    );
  check(
    '[一](page.md#站点操作) [二](page.md#hello-world-1)\n\n```md\n[x](bad.md)\n```\n\n`pnpm db:setup`'
  );
  assert.throws(() => check('`pnpm --silent template:missing`'), /missing/);
  assert.throws(() => check('[失效](page.md#失效)'), /失效/);
  assert.throws(() => check('## Start\n[wrong](#finish)'), /finish/);
  for (const cmd of [
    'db:missing',
    'cf:missing',
    'template:missing',
    'rbac:missing',
    'verify:missing',
  ]) {
    assert.throws(() => check('`pnpm ' + cmd + '`'), /missing/);
    assert.throws(() => check('```bash\npnpm run ' + cmd + '\n```'), /missing/);
  }
});
test('a skill must have a real navigation link', () => {
  const skill = '.claude/skills/demo/SKILL.md';
  const check = (nav: string) =>
    checkGuides(
      [
        ['docs/README.md', nav],
        [skill, '---\nname: demo\n---'],
      ],
      {}
    );
  check('[demo](../' + skill + ')');
  assert.throws(() => check('`[demo](../' + skill + ')`'), /Unlisted/);
});
test('module index tracks additions and deletions without a fixed count', () => {
  const tree =
    '├── modules/\n│   ├── ai-tasks/service.ts\n│   └── config/\n├── server/\n';
  checkModuleIndex(tree, ['config', 'ai-tasks']);
  assert.throws(() => checkModuleIndex(tree, ['config', 'ai-tasks', 'new']));
  assert.throws(() => checkModuleIndex(tree, ['config']));
  assert.throws(() =>
    checkModuleIndex(tree.replace('modules/', 'modules/ (2 modules)'), [
      'config',
      'ai-tasks',
    ])
  );
});
