import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import MarkdownIt from 'markdown-it';
import { format } from 'prettier';

import { resolveCapabilities } from '../src/lib/capability-dependencies.mjs';

const designFile = 'DESIGN.md';
const tokenFile = 'src/product/design.css';
const siteFile = 'src/product/site.json';
const sections = ['品牌', '布局', '交互', '约束'];
const tokens = [
  '--primary',
  '--primary-foreground',
  '--ring',
  '--radius',
  '--background',
  '--foreground',
];
const tokenName = '--[a-zA-Z_][\\w-]*';
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '');
const declarations = (source) =>
  [
    ...source.matchAll(
      new RegExp(`["']?(${tokenName})["']?\\s*:\\s*([^;}]*)`, 'g')
    ),
  ].map(([, name, value]) => [name, value.trim()]);
const variableUses = (source) =>
  [
    ...source.matchAll(
      new RegExp(
        `(?:var\\(\\s*|[\\[(](?:[\\w-]+:)?)(${tokenName})(?=[\\s,)\\]])`,
        'g'
      )
    ),
  ].map(([, name]) => name);

function checkBrief(markdown, errors) {
  const parsed = new MarkdownIt().parse(
    markdown.replace(/<!--[\s\S]*?-->/g, ''),
    {}
  );
  const filled = new Set();
  let section = '';
  for (const [index, token] of parsed.entries()) {
    if (token.type === 'heading_open' && token.level === 0) {
      if (token.tag === 'h1' || token.tag === 'h2') {
        const next = parsed[index + 1]?.content.trim();
        section = token.tag === 'h2' && sections.includes(next) ? next : '';
      }
      continue;
    }
    if (!section) continue;
    const previous = parsed[index - 1];
    if (
      token.type === 'inline' &&
      token.content.trim() &&
      previous?.type !== 'heading_open'
    ) {
      filled.add(section);
    }
  }
  for (const name of sections) {
    if (!filled.has(name))
      errors.push(`${designFile} 缺少非空二级章节「${name}」。`);
  }
}

function validToken(name, value) {
  if (!value || /^(?:initial|inherit|unset|revert(?:-layer)?)$/i.test(value)) {
    return false;
  }
  if (name === '--radius') {
    return /^(?:0|(?:\d*\.)?\d+(?:[a-z]+|%)|(?:var|calc|min|max|clamp)\(.+\))$/i.test(
      value
    );
  }
  return /^(?:#[a-f0-9]{3,4}|#[a-f0-9]{6}|#[a-f0-9]{8}|[a-z]+|[a-z][a-z-]*\(.+\))$/i.test(
    value
  );
}

async function checkTokens(css, errors) {
  let formatted;
  try {
    formatted = withoutComments(await format(css, { parser: 'css' }));
  } catch (error) {
    errors.push(`${tokenFile} CSS 无效。 ${error.message.split('\n')[0]}`);
    return;
  }
  const rules = [
    ...formatted.matchAll(/(?:^|(?<=[{};]))\s*([^{};]+)\{([^{}]*)\}/g),
  ];
  for (const selector of [
    ':root:not([data-theme])',
    '.dark:not([data-theme])',
  ]) {
    const options = rules.filter(([, list]) =>
      list
        .split(',')
        .some(
          (part) =>
            part.trim().replace(/\(\s+/g, '(').replace(/\s+\)/g, ')') ===
            selector
        )
    );
    if (!options.length) {
      errors.push(`${tokenFile} 缺少选择器 ${selector}。`);
      continue;
    }
    const values = new Map(options.flatMap(([, , body]) => declarations(body)));
    for (const name of tokens) {
      const value = values.get(name);
      if (!validToken(name, value?.replace(/\s*!important$/i, ''))) {
        errors.push(`${tokenFile} 的 ${selector} 缺少有效的 ${name}。`);
      }
    }
  }
}

const advice = [
  [
    /(?:#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab)\(|\b(?:bg|text|border|ring)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b)/i,
    '使用主题颜色变量代替硬编码颜色',
  ],
  [
    /(?:\btext-\[(?:length:)?-?(?:\d*\.)?\d+(?:px|rem|em|vw)\]|\bfont(?:Size|-size)\s*:\s*['"]?(?:\d*\.)?\d+)/,
    '优先复用字号规范',
  ],
  [
    /(?:\b(?:[mp][trblxyse]?|gap(?:-[xy])?|space-[xy])-\[-?(?:\d*\.)?\d+(?:px|rem|em|vw|vh|%)\]|\b(?:gap|padding|margin)(?:[A-Z][a-z]+|-[a-z-]+)?\s*:\s*['"]?-?(?:\d*\.)?\d+)/,
    '优先复用间距规范',
  ],
];

const scopeFiles = [
  'src/routes/index.tsx',
  'src/blocks/tool-directory.tsx',
  'src/routes/tools',
  'src/components/tools',
];
const codeFile = /\.(?:css|tsx?|jsx?|mdx)$/;

function sourceFiles(root, path) {
  if (!existsSync(join(root, path))) return [];
  if (codeFile.test(path)) return [path];
  return readdirSync(join(root, path), { withFileTypes: true }).flatMap(
    (entry) => {
      const child = join(path, entry.name);
      if (entry.isDirectory()) return sourceFiles(root, child);
      return entry.isFile() && codeFile.test(child) ? [child] : [];
    }
  );
}

function checkSources(root, css, errors, warnings) {
  const globalCss = join(root, 'src/styles/globals.css');
  const shared = existsSync(globalCss) ? readFileSync(globalCss, 'utf8') : '';
  const routes = join(root, 'src/routes');
  const flatTools = existsSync(routes)
    ? readdirSync(routes, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() &&
            /^tools\./.test(entry.name) &&
            codeFile.test(entry.name)
        )
        .map((entry) => join('src/routes', entry.name))
    : [];
  const files = [
    ...scopeFiles.flatMap((path) => sourceFiles(root, path)),
    ...flatTools,
  ].sort();
  const sources = new Map(
    files.map((file) => [
      file,
      withoutComments(readFileSync(join(root, file), 'utf8')).replace(
        /^\s*\/\/[^\n]*/gm,
        ''
      ),
    ])
  );
  const defined = new Set(
    [withoutComments(shared), css, ...sources.values()].flatMap((source) =>
      declarations(source).map(([name]) => name)
    )
  );
  const scan = new Map([[tokenFile, css], ...sources]);
  const components = new Map();
  for (const [file, source] of scan) {
    for (const name of new Set(variableUses(source))) {
      if (!defined.has(name))
        errors.push(`${file} 使用未声明的设计变量 ${name}。`);
    }
    if (file === tokenFile) continue;
    for (const [pattern, message] of advice) {
      if (pattern.test(source)) warnings.push(`${file}：${message}。`);
    }
    for (const [, name] of source.matchAll(
      /\b(?:function|const)\s+([A-Z][A-Za-z0-9]*)\s*(?:\(|=)/g
    )) {
      const first = components.get(name);
      if (first && first !== file)
        warnings.push(`${file} 与 ${first} 可能重复定义组件 ${name}。`);
      if (!first) components.set(name, file);
      if (
        /^(?:Styled|Custom|Tool)(?:Button|Input|Card|Dialog|Select)$/.test(name)
      ) {
        warnings.push(`${file} 的 ${name} 可能重复实现已有基础组件。`);
      }
    }
  }
}

export async function checkDesign(root = process.cwd()) {
  const errors = [];
  const warnings = [];
  const hasBrief = existsSync(join(root, designFile));
  const hasTokens = existsSync(join(root, tokenFile));
  let preset = 'legacy';
  if (existsSync(join(root, siteFile))) {
    try {
      const site = JSON.parse(readFileSync(join(root, siteFile), 'utf8'));
      if (!site || typeof site !== 'object' || Array.isArray(site)) {
        throw new Error('必须是 JSON 对象');
      }
      if (Object.hasOwn(site, 'preset')) preset = site.preset;
      if (Object.hasOwn(site, 'use')) {
        resolveCapabilities(site);
        preset = 'light';
      }
      if (!['legacy', 'light', 'server', 'saas'].includes(preset)) {
        throw new Error('preset 必须为 legacy、light、server 或 saas');
      }
    } catch (error) {
      errors.push(`${siteFile} 无效。 ${error.message}`);
    }
  }
  if (preset === 'legacy' && !hasBrief && !hasTokens && errors.length === 0) {
    return { errors, warnings, skipped: true };
  }
  if (hasBrief)
    checkBrief(readFileSync(join(root, designFile), 'utf8'), errors);
  else errors.push(`缺少 ${designFile}。`);
  const css = hasTokens ? readFileSync(join(root, tokenFile), 'utf8') : '';
  if (hasTokens) await checkTokens(css, errors);
  else errors.push(`缺少 ${tokenFile}。`);
  checkSources(root, withoutComments(css), errors, warnings);
  return { errors, warnings, skipped: false };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const result = await checkDesign();
    for (const error of result.errors) console.error(`错误：${error}`);
    for (const warning of result.warnings) console.warn(`提示：${warning}`);
    if (result.errors.length) process.exitCode = 1;
    else
      console.log(
        result.skipped
          ? '旧站尚未启用设计文件，跳过设计检查。'
          : '设计检查通过。'
      );
  } catch (error) {
    console.error(`设计检查失败。 ${error.message}`);
    process.exitCode = 1;
  }
}
