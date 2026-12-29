// Inspect the site's local delta, not just files changed by both sides. An
// old registration can live in a different file than its new destination.
const declarations = [
  ['pricing', 'pricing', '商品编号、金额及模拟渠道'],
  ['tasks', 'tasks', '任务键和历史兼容性'],
  ['events', 'events', '事件名称及客户端权限'],
  ['ai-tools', 'ai', '模型与工具映射'],
];
const moved = [
  ['bundle.ts', 'site-bundle.ts'],
  ['capabilities.ts', 'capabilities.ts'],
  ['capability-dependencies.mjs', 'capability-dependencies.mjs'],
  ['access.ts', 'site-access.ts'],
];

function tracked(git, ref) {
  return new Set(
    git([
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      ref,
      '--',
      'src/product/',
      'src/lib/',
    ])
      .split('\0')
      .filter(Boolean)
  );
}

// Git emits matching *paths* only. No ignored paths, filters, source text,
// credentials or private working schemas are needed for this heuristic.
function callers(git, localChanges, module) {
  const found = new Set();
  const pattern = module.endsWith('.ts')
    ? module.slice(0, -3) + '([.][jt]s)?'
    : module.replace('.', '[.]');
  const candidates = [...localChanges].filter(
    (file) =>
      /^(src|tests|scripts)\/.*[.][mc]?[jt]sx?$/.test(file) &&
      !file.startsWith('src/config/db/')
  );
  const groups = new Map();
  for (const file of candidates) {
    const depth = file.startsWith('src/product/')
      ? file.split('/').length - 3
      : -1;
    const files = groups.get(depth) ?? [];
    files.push(':(literal)' + file);
    groups.set(depth, files);
  }
  for (const [depth, group] of groups) {
    // Only src/product/** can reach these modules with bare ./ or ../
    // segments. A ./capabilities beside src/lib/site-access is already new.
    const local =
      depth < 0 ? '' : '|' + (depth ? '[.][.]/'.repeat(depth) : '[.]/');
    for (let i = 0; i < group.length; i += 128) {
      const files = group.slice(i, i + 128);
      for (const view of ['--cached', '--untracked']) {
        const paths = git(
          [
            'grep',
            view,
            '--no-textconv',
            '-z',
            '-l',
            '-E',
            '-e',
            `['"]([^'"]*/product/${local})${pattern}['"]`,
            '--',
            ...files,
          ],
          { optional: true }
        );
        for (const path of paths?.split('\0') ?? []) if (path) found.add(path);
      }
    }
  }
  return [...found].sort();
}

export function migrationWarnings(
  git,
  baseline,
  target,
  incoming,
  localChanges
) {
  if (!incoming.length || !localChanges.size) return [];
  const before = tracked(git, baseline);
  const after = tracked(git, target);
  const warnings = [];
  for (const [from, to, preserve] of declarations) {
    const legacy = 'src/config/' + from + '.ts';
    const product = 'src/product/' + to + '.ts';
    if (
      !before.has(product) &&
      after.has(product) &&
      localChanges.has(legacy)
    ) {
      warnings.push(`迁移 ${legacy} → ${product}，保留${preserve}。`);
    }
    if (incoming.includes(product) && localChanges.has(product)) {
      warnings.push(`本站已改动 ${product}，请手工合并并核对${preserve}。`);
    }
  }
  for (const [from, to] of moved) {
    const legacy = 'src/product/' + from;
    const dest = 'src/lib/' + to;
    if (before.has(dest) || !after.has(dest)) continue;
    if (localChanges.has(legacy) || localChanges.has(dest)) {
      warnings.push(
        from === 'access.ts'
          ? `核对 ${legacy} → ${dest}，本站限制保留在 productPathAllowed，复验自定义路由及回调。`
          : `核对本站改动 ${legacy} → ${dest}，保留能力依赖与构建约束。`
      );
    }
    for (const path of callers(git, localChanges, from)) {
      warnings.push(
        `核对旧引用 ${JSON.stringify(path)}，${legacy} → ${dest}。`
      );
    }
  }
  return warnings;
}
