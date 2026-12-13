import { spawnSync } from 'node:child_process';

const usage =
  '用法: node scripts/template.mjs status|diff [--ref <本地 Git 引用>]';

function git(args, { optional = false } = {}) {
  const result = spawnSync(
    'git',
    ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      maxBuffer: 32 * 1024 * 1024,
    }
  );
  if (result.status === 0) return result.stdout;
  if (optional && result.status === 1) return undefined;
  throw new Error(
    `Git ${args[0]} 失败。请检查当前工作区、Git 版本和本地对象是否可用。`,
    { cause: result.error }
  );
}

function resolveCommit(ref) {
  return git(
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
    {
      optional: true,
    }
  )?.trim();
}

function findBaseline() {
  const trailers = git([
    'log',
    '--first-parent',
    '--no-notes',
    '--no-show-signature',
    '--format=%(trailers:key=Template-sync,unfold)',
    'HEAD',
    '--',
  ]);
  const lastTrailer = trailers
    .split('\n')
    .find((line) => /^Template-sync:/i.test(line));
  if (!lastTrailer)
    return {
      problem:
        'HEAD 第一父链没有 Template-sync trailer。请从同步记录确认上次模板提交。',
    };
  const value = lastTrailer.slice('Template-sync:'.length).trim();
  if (!/^[a-f0-9]{7,64}$/i.test(value)) {
    return {
      problem: '最近一次 Template-sync 应记录模板提交 SHA。请核对同步记录。',
    };
  }
  const commit = resolveCommit(value);
  return commit
    ? { commit }
    : {
        problem: 'Template-sync 指向的提交在本地不可用。请核对基线和本地历史。',
      };
}

function changedPaths(from, to) {
  return git([
    'diff',
    '--name-only',
    '-z',
    '--no-renames',
    '--no-ext-diff',
    from,
    to,
    '--',
  ])
    .split('\0')
    .filter(Boolean);
}

const review = [
  {
    title: '数据库和迁移',
    includes:
      /^(?:src\/config\/db\/|src\/core\/db\/|drizzle(?:\/|\.)|migrations\/|scripts\/db-setup\.mjs$)/,
    detail:
      '按方言移植到站点的 schema.ts，保留自定义表。生成并审查 SQL，经授权后再执行迁移。',
  },
  {
    title: '权限',
    includes:
      /(?:^|\/)(?:rbac|admin-operations\.ts|admin-token\.ts|admin-auth\.ts)|^src\/(?:routes\/api\/admin\/|server\/admin\/)|^scripts\/(?:init-rbac|assign-role)\.ts$/,
    detail:
      '对照新增权限、现有角色和通配权限，经授权后再登记。验收普通角色、管理员和 Agent 的访问范围。',
  },
  {
    title: '环境和配置',
    includes:
      /^(?:\.env(?:\.|$)|src\/config\/|src\/modules\/config\/|wrangler\.|vite\.config\.|Dockerfile|\.github\/workflows\/|pnpm-lock\.yaml$|package\.json$)/,
    detail:
      '核对新增配置项、依赖和部署变量，在各环境独立设置，凭据留在受控位置。',
  },
  {
    title: '测试',
    includes:
      /^(?:src\/|scripts\/|tests\/|package\.json$|pnpm-lock\.yaml$|vite\.config\.)/,
    detail:
      '按 docs/README.md 选择检查，涉及页面时覆盖桌面和手机。支付、审核、任务和原子写入按改动联测。',
  },
];

function run(args) {
  const [command, option, providedRef] = args;
  if (
    !['status', 'diff'].includes(command) ||
    (args.length !== 1 &&
      (args.length !== 3 || option !== '--ref' || !providedRef?.trim()))
  ) {
    throw new Error(usage);
  }

  const branch = git(['branch', '--show-current']).trim();
  const head = resolveCommit('HEAD');
  if (!head) throw new Error('当前工作区没有 HEAD 提交。');
  const ref =
    providedRef ??
    (git(['symbolic-ref', '--quiet', 'refs/remotes/upstream/HEAD'], {
      optional: true,
    })?.trim() ||
      'refs/remotes/upstream/main');
  const target = resolveCommit(ref);
  const { commit: baseline, problem } = findBaseline();
  const dirty = git([
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignore-submodules=dirty',
  ])
    .split('\0')
    .filter(Boolean);

  console.log(`站点: ${branch || '(detached HEAD)'} @ ${head}`);
  console.log(
    `工作区: ${dirty.length ? `${dirty.length} 个未提交路径` : '干净'}`
  );
  console.log(`模板目标: ${JSON.stringify(ref)} @ ${target || 'UNKNOWN'}`);
  console.log(`Template-sync 基线: ${baseline || 'UNKNOWN'}`);
  if (problem) console.log(problem);
  if (!target)
    console.log(
      '目标提交在本地不可用。请检查 upstream 本地引用，或用 --ref 指定本地模板分支、标签或提交。'
    );

  const ancestor =
    baseline &&
    target &&
    git(['merge-base', '--is-ancestor', baseline, target], {
      optional: true,
    }) !== undefined;
  if (baseline && target && !ancestor) {
    console.log(
      '本地历史无法证明基线是目标的祖先。请检查目标引用、浅克隆边界和模板历史。'
    );
  }
  if (!ancestor) {
    if (command === 'diff') process.exitCode = 1;
    return;
  }

  const incomingCount = git([
    'rev-list',
    '--count',
    `${baseline}..${target}`,
    '--',
  ]).trim();
  console.log(`已在本地的模板后续提交: ${incomingCount}`);
  if (command === 'status') return;

  const incoming = changedPaths(baseline, target);
  const sitePaths = new Set([
    ...changedPaths(baseline, head),
    ...dirty.map((entry) => entry.slice(3)),
  ]);
  console.log(`\n模板变更路径 (${incoming.length})`);
  for (const path of incoming) console.log(JSON.stringify(path));

  const overlap = incoming.filter(
    (path) =>
      sitePaths.has(path) ||
      [...sitePaths].some(
        (sitePath) =>
          sitePath.startsWith(path + '/') || path.startsWith(sitePath + '/')
      )
  );
  console.log(`\n潜在冲突路径 (${overlap.length})`);
  for (const path of overlap) console.log(JSON.stringify(path));
  console.log(
    '按模板基线比对站点提交与未提交路径。请人工核对冲突和跨文件依赖。'
  );

  for (const { title, includes, detail } of review) {
    if (incoming.some((path) => includes.test(path)))
      console.log(`\n${title}: ${detail}`);
  }
  if (incoming.length)
    console.log('\n逐项核对 UPGRADING.md，确认生产迁移、配置和发布的授权。');
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
