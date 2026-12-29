import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import MarkdownIt from 'markdown-it';

// Parse only. Never render Markdown or execute the commands in a guide.
const md = new MarkdownIt({ html: true });
export const endMarker = '<!-- XIANFENG_AGENT_RULES_END -->';
export const maxBytes = 24 * 1024;

// Check the relevant paragraph group, not a mention elsewhere in the file.
// These are regression probes. Changes to meaning still require diff review.
const required = {
  '01': [
    /审查.*只读/,
    /未经.*授权.*不得.*推送.*合并.*迁移.*发布/,
    /付费/,
    /敏感配置/,
    /外部测试/,
  ],
  '02': [
    /worktree/,
    /保护.*改动/,
    /不得覆盖.*schema\.ts/,
    /db:setup/,
    /rbac:init/,
  ],
  '03': [
    /开工/,
    /定义/,
    /复用/,
    /实现/,
    /回归/,
    /交付/,
    /先复现/,
    /全部适用流程/,
  ],
  '04': [
    /禁止跨模块/,
    /只依赖.*core.*config.*lib.*drizzle-orm/,
    /src\/server\//,
    /src\/product\//,
    /白名单.*只减不增/,
    /payment.*config.*credits.*subscriptions.*notify.*guest-posts/,
    /ai-tasks.*credits/,
  ],
  '05': [
    /禁止.*db\(\)/,
    /runAdminRoute/,
    /admin-operations/,
    /显式权限/,
    /sitePathAccess/,
    /FeatureGate/,
    /userFeatureEnabled/,
    /所有者/,
    /respData/,
  ],
  '06': [
    /禁止.*fetch/,
    /api-client/,
    /en,zh/,
    /TanStack Form/,
    /useConfirm/,
    /禁止手改/,
    /asChild/,
    /DataTable/,
    /useSession/,
  ],
  '07': [
    /atomic\(\)/,
    /禁止.*db\(\)\.transaction/,
    /先.*读/,
    /写入之间禁止读取/,
    /guard/,
    /AtomicGuardError/,
    /100/,
    /planConsume/,
    /planDeductForRefund/,
  ],
  '08': [
    /服务端.*pricing/,
    /币种/,
    /幂等/,
    /唯一键/,
    /禁止.*订单状态/,
    /atomic.*guard/,
    /并发测试/,
  ],
  '09': [/验签/, /核对.*商户/, /金额/, /币种/, /幂等/],
  10: [/独立权限/, /显式/, /禁止.*通配/, /拒绝.*权限上限/, /beyondCeiling/],
  11: [
    /saveConfigs/,
    /ENDPOINT_SECRETS/,
    /脱敏/,
    /enforceMinIntervalRateLimit/,
    /禁止.*SVG/,
    /requireLocalEmailVerified/,
  ],
  12: [
    /beginTaskRequest/,
    /rejectTaskRequest/,
    /受理后.*taskRun/,
    /禁止.*提示词/,
    /禁止.*taskEvent/,
    /recordEvent/,
    /client: true/,
    /所有者/,
  ],
  13: [
    /submitModeratedTask/,
    /审核/,
    /结算/,
    /私有结果/,
    /轮询/,
    /真实审核.*默认阻塞上线/,
    /禁止绕过/,
  ],
  14: [
    /adminMcp/,
    /productPathAllowed/,
    /productTools/,
    /toolHead/,
    /toolRateLimit/,
    /design:check/,
    /verify:product/,
    /businessSession/,
    /guest_post/,
    /重试/,
  ],
  15: [
    /pnpm build/,
    /tsc --noEmit/,
    /Playwright.*桌面.*手机/,
    /check:guides/,
    /UNKNOWN/,
  ],
  16: [
    /提交前必须.*security-scan/,
    /脚本扫描.*差异安全审查/,
    /HIGH.*禁止提交/,
    /check:staged/,
    /noreply/,
  ],
  17: [/UPGRADING\.md/, /Template-sync/, /子站定制/, /基线/],
  18: [/PROGRESS\.md/, /磁盘/, /端口/, /\.verify/, /禁止强删/],
};

function inlineText(token, skipLinks = false) {
  let insideLink = false;
  return token.children
    .map((child) => {
      if (child.type === 'link_open') insideLink = true;
      if (child.type === 'link_close') insideLink = false;
      if (insideLink && skipLinks) return '';
      return ['text', 'code_inline'].includes(child.type) ? child.content : '';
    })
    .join('');
}

function headings(tokens) {
  const entries = [];
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'heading_open' && token.level === 0) {
      entries.push({ title: inlineText(tokens[i + 1]), tag: token.tag, i });
    }
  }
  return entries;
}

export function checkAgentRules(source) {
  const bytes = Buffer.byteLength(source);
  assert(bytes <= maxBytes, 'AGENTS.md exceeds 24 KiB: ' + bytes);
  const tokens = md.parse(source, {});
  assert(
    tokens.at(-1)?.type === 'html_block' &&
      tokens.at(-1).content.trim() === endMarker &&
      source.split(endMarker).length === 2,
    'AGENTS.md missing unique final marker'
  );
  const sections = headings(tokens);
  const intro = tokens
    .slice(0, sections[2]?.i)
    .filter((t) => t.type === 'inline')
    .map((t) => inlineText(t, true))
    .join(' ');
  assert(
    intro.includes('XIANFENG_AGENT_RULES_END') &&
      intro.includes('分段读到末尾'),
    'Missing truncation recovery instructions'
  );
  const seen = new Set();
  for (const [index, { title, i }] of sections.entries()) {
    const body = tokens
      .slice(i + 1, sections[index + 1]?.i)
      .filter((t) => t.type === 'inline')
      .map((t) => inlineText(t, true))
      .join('\n');
    const id = title.match(/\bRULE-(\d{2})\b/)?.[1];
    if (!id) continue;
    assert(required[id] && !seen.has(id), 'Unexpected or duplicate RULE-' + id);
    seen.add(id);
    for (const pattern of required[id]) {
      assert(
        pattern.test(body),
        'AGENTS.md RULE-' + id + ' missing ' + pattern
      );
    }
  }
  for (const id of Object.keys(required))
    assert(seen.has(id), 'Missing RULE-' + id);
  // Keep the original entry points tied to the rules they introduce.
  for (const [tag, name, rule] of [
    ['h3', 'Shared task lifecycle', '12'],
    ['h3', 'Atomic writes', '07'],
    ['h2', 'Security & Integrity Rules', '08'],
    ['h2', 'Critical Rules', '01'],
    ['h2', 'Database Schema', '07'],
  ]) {
    const index = sections.findIndex(
      (s) => s.tag === tag && s.title.startsWith(name)
    );
    assert(index >= 0, 'Missing core rules: ' + name);
    const section = sections[index];
    const first = tag === 'h2' ? sections[index + 1] : section;
    assert(
      first?.tag === 'h3' && first.title.includes('RULE-' + rule),
      'Invalid core rules: ' + name
    );
    if (name === 'Database Schema') {
      const text = tokens
        .slice(section.i + 1, first.i)
        .filter((t) => t.type === 'inline')
        .map((t) => inlineText(t, true))
        .join(' ');
      for (const term of [
        'schema.sqlite.ts',
        'schema.postgres.ts',
        'schema.mysql.ts',
        'db:generate',
        'db:migrate',
        '回退',
        '获准',
      ]) {
        assert(text.includes(term), 'Database Schema missing ' + term);
      }
    }
  }
  assert(
    sections[1]?.title === 'Critical Rules' &&
      [...seen].slice(0, 3).join() === '01,02,03',
    'Keep Critical Rules and RULE-01/02/03 first'
  );
}

export function checkModuleIndex(architecture, dirs) {
  const area = architecture.match(
    /^[├└]── modules\/.*$[\s\S]*?(?=^[├└]── |^```)/m
  )?.[0];
  assert(
    area && !/\d+ modules\b/.test(area),
    'Missing module index or fixed module count'
  );
  const names = [...area.matchAll(/^│   [├└]── ([\w-]+)\//gm)].map((m) => m[1]);
  assert.deepEqual(
    names.sort(),
    [...dirs].sort(),
    'docs/architecture.md module index drift'
  );
}

function anchors(tokens) {
  const used = new Set();
  for (const { title } of headings(tokens)) {
    const base = title
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
      .replaceAll(' ', '-');
    let id = base;
    for (let n = 1; used.has(id); n++) id = base + '-' + n;
    used.add(id);
  }
  return used;
}

export function checkGuides(sources, scripts) {
  const pages = new Map();
  const skills = [];
  const commands =
    /\bpnpm\s+(?:--silent\s+)?(?:run\s+)?((?:check|test|site|verify|template|design|db|rbac|cf|admin):[\w:-]+|build|dev|start)(?=\s|$)/g;
  for (const [file, source] of sources) {
    const tokens = md.parse(source, {});
    const links = [];
    if (file.endsWith('/SKILL.md')) {
      const name = basename(dirname(file));
      assert.equal(source.match(/^name: (.+)$/m)?.[1], name, file);
      skills.push(file);
    }
    for (const token of tokens) {
      const snippets = [];
      if (token.type === 'fence' && /^(bash|sh|shell|zsh)\b/.test(token.info))
        snippets.push(token.content);
      for (const child of token.children ?? []) {
        if (child.type === 'code_inline') snippets.push(child.content);
        if (child.type !== 'link_open') continue;
        const href = child.attrGet('href');
        if (/^(?:[a-z]+:|\/|<|\{)/i.test(href)) continue;
        links.push(href);
      }
      for (const snippet of snippets) {
        for (const [, command] of snippet.matchAll(commands))
          assert(Object.hasOwn(scripts, command), file + ' → pnpm ' + command);
      }
    }
    pages.set(resolve(file), { links, anchors: anchors(tokens) });
  }
  let count = 0;
  const navigation = new Set();
  for (const [file, page] of pages) {
    for (const href of page.links) {
      const [path, fragment] = href.split('#');
      const local = decodeURIComponent(path.split('?')[0]);
      const target = local ? resolve(dirname(file), local) : file;
      assert(
        pages.has(target) || existsSync(target),
        file + ' → ' + decodeURI(href)
      );
      if (fragment && target.endsWith('.md')) {
        assert(
          pages.get(target)?.anchors.has(decodeURIComponent(fragment)),
          file + ' → ' + decodeURI(href)
        );
      }
      if (file === resolve('docs/README.md')) navigation.add(target);
      count++;
    }
  }
  for (const file of skills)
    assert(navigation.has(resolve(file)), 'Unlisted skill: ' + file);
  return { links: count, skills: skills.length };
}
