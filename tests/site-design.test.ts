import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

import { checkDesign } from '../scripts/check-design.mjs';
import { gateCommands, gatePlan } from '../scripts/gate-plan.mjs';

const brief = `# 工具设计

## 品牌
以蓝绿色标识主要操作。

## 布局
桌面输入区与结果区并排。

## 交互
提交后显示当前状态。

## 约束
手机切换为单列。
`;
const declarations = `
  --primary: #056c65;
  --primary-foreground: white;
  --ring: var(--primary);
  --radius: 0.5rem;
  --background: oklch(0.95 0.01 160);
  --foreground: #1a1a1a;
`;
const css = `
@layer base {
  :root:not([data-theme]) { ${declarations} }
  .dark:not([data-theme]) { ${declarations} }
}
`;
const cli = resolve('scripts/check-design.mjs');

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'site-design-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, content: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  return { root, write };
}

function configuredSite(t: TestContext) {
  const result = fixture(t);
  result.write('src/product/site.json', '{"preset":"light"}');
  result.write('DESIGN.md', brief);
  result.write('src/product/design.css', css);
  return result;
}

test('old sites can run the check without migrating', async (t) => {
  const { root, write } = fixture(t);
  write('src/product/site.json', '{"preset":"legacy"}');
  assert.deepEqual(await checkDesign(root), {
    errors: [],
    warnings: [],
    skipped: true,
  });
});

test('light, server and SaaS sites all require both design files', async (t) => {
  const { root, write } = fixture(t);
  for (const preset of ['light', 'server', 'saas']) {
    write('src/product/site.json', JSON.stringify({ preset }));
    const result = await checkDesign(root);
    assert.deepEqual(result.errors, [
      '缺少 DESIGN.md。',
      '缺少 src/product/design.css。',
    ]);
    assert.equal(result.skipped, false);
  }
});

test('checks shared and product tokens, with the scan limited to the tool workspace', async (t) => {
  const { root, write } = configuredSite(t);
  write('src/styles/globals.css', ':root { --muted: #eee; }');
  write(
    'src/routes/tools/sample/details.tsx',
    `
    export const Details = () => (
      <section className="bg-(--muted) text-[var(--foreground)]" />
    );
  `
  );
  write(
    'src/routes/settings/profile.tsx',
    'const color = "var(--account-bg)";'
  );
  write('src/routes/tools/sample/style.css', '/* color: var(--in-comment); */');
  assert.deepEqual(await checkDesign(root), {
    errors: [],
    warnings: [],
    skipped: false,
  });
});

test('requires filled Markdown sections and valid token overrides in both scopes', async (t) => {
  const { root, write } = configuredSite(t);
  write(
    'DESIGN.md',
    brief
      .replace('以蓝绿色标识主要操作。', '<!-- Draft later -->')
      .replace('## 布局', '### 布局')
      .replace('桌面输入区与结果区并排。', '')
      .replace('提交后显示当前状态。', '```md\n## 交互\n```')
  );
  write(
    'src/product/design.css',
    `
    :root:not([data-theme]) {
      ${declarations}
      --radius: none;
      --primary: ;
    }
    .dark [data-theme] { ${declarations} }
    .dark :not([data-theme]) { ${declarations} }
  `
  );

  const { errors } = await checkDesign(root);
  const output = errors.join('\n');
  for (const section of ['品牌', '布局', '交互']) {
    assert.match(output, new RegExp('非空二级章节「' + section + '」'));
  }
  assert.match(output, /:root:not\(\[data-theme\]\) 缺少有效的 --primary。/);
  assert.match(output, /:root:not\(\[data-theme\]\) 缺少有效的 --radius。/);
  assert.match(output, /缺少选择器 \.dark:not\(\[data-theme\]\)/);
});

test('invalid site data and malformed CSS fail the CLI', (t) => {
  const { root, write } = configuredSite(t);
  write('src/product/site.json', '{"preset":null}');
  write('src/product/design.css', ':root:not([data-theme]) { --primary: red;');
  const result = spawnSync(process.execPath, [cli], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /site\.json 无效/);
  assert.match(result.stderr, /design\.css CSS 无效/);
});

test('unknown variables fail with their source path even if a fallback is supplied', (t) => {
  const { root, write } = configuredSite(t);
  write(
    'src/routes/tools.sample.tsx',
    `
    export const Sample = () => (
      <div className="bg-[var(--unknown,#123)] text-(color:--unknown-text)" />
    );
  `
  );
  const result = spawnSync(process.execPath, [cli], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /src\/routes\/tools\.sample\.tsx 使用未声明的设计变量 --unknown。/
  );
  assert.match(result.stderr, /使用未声明的设计变量 --unknown-text。/);
});

test('hard-coded styling and duplicate component names emit non-blocking advice', (t) => {
  const { root, write } = configuredSite(t);
  write(
    'src/routes/tools/sample.tsx',
    `
    export const CustomCard = () => <div className="bg-[#123] text-[13px] p-[12px]" />;
  `
  );
  write(
    'src/components/tools/card.tsx',
    'export const CustomCard = () => <div />;'
  );
  const result = spawnSync(process.execPath, [cli], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /设计检查通过/);
  for (const message of [
    '硬编码颜色',
    '字号规范',
    '间距规范',
    '重复定义组件',
  ]) {
    assert.match(result.stderr, new RegExp(message));
  }
});

test('working and index gate plans check design once before testing the snapshot', () => {
  for (const suites of [gatePlan([]), gatePlan([], true)]) {
    const commands = gateCommands(suites);
    assert.equal(
      commands.filter((command) => command === 'design:check').length,
      1
    );
    assert.ok(
      commands.indexOf('design:check') < commands.indexOf('test:product')
    );
  }
});
