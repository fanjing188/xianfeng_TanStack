import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveCapabilities } from '../src/lib/capability-dependencies.mjs';
import { createSiteDesign } from './site-design.mjs';
import {
  appEnv,
  choosePort,
  isRunning,
  launch,
  localPreview,
} from './site-local-dev.mjs';

export const sourceRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..'
);

const presets = ['light', 'server', 'saas'];
const examples = ['compress', 'text', 'ai', 'unit'];
const baselineFile = '.site-template.json';
const productFile = 'src/product/site.json';
const stateFile = '.git/site-create.json';
const briefFile = '.git/PRODUCT-BRIEF.md';
const installLog = '.git/site-install.log';

export function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function git(cwd, args, optional = false) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
  );
  try {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    if (optional && error.status != null) return null;
    throw new Error(`Git ${args[0]} 失败`, { cause: error });
  }
}

// Validate existing ancestors without following symlinks before making writes.
function safePath(root, file) {
  let path = root;
  const parts = file.split('/');
  for (const [index, part] of parts.entries()) {
    path = join(path, part);
    const entry = stat(path);
    if (
      entry &&
      (entry.isSymbolicLink() ||
        !(index === parts.length - 1
          ? entry.isFile() || entry.isDirectory()
          : entry.isDirectory()))
    ) {
      throw new Error(`目标路径类型不安全: ${path}`);
    }
  }
  return path;
}

function localFile(root, file) {
  const path = safePath(root, file);
  return stat(path) ? readFileSync(path) : null;
}

function saveFile(root, file, content, mode = 0o644) {
  const path = safePath(root, file);
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(
    dirname(path),
    `.${basename(path)}.${randomBytes(8).toString('hex')}`
  );
  writeFileSync(temp, content, { flag: 'wx', mode });
  try {
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
function readJson(root, file) {
  const content = localFile(root, file);
  return content === null ? null : JSON.parse(content.toString());
}

function canonicalTarget(path) {
  if (!path || !isAbsolute(path)) throw new Error('--dir 必须是绝对路径');
  let ancestor = resolve(path);
  const tail = [];
  while (!stat(ancestor)) {
    tail.unshift(basename(ancestor));
    ancestor = dirname(ancestor);
  }
  if (stat(ancestor).isSymbolicLink() && tail.length === 0) {
    throw new Error('--dir 不能指向符号链接');
  }
  return {
    target: join(realpathSync(ancestor), ...tail),
    ancestor: realpathSync(ancestor),
  };
}

function isInside(parent, child) {
  const path = relative(parent, child);
  return (
    path === '' ||
    (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  );
}

function selections(values = []) {
  if (values.some((value) => value !== 'all' && !examples.includes(value))) {
    throw new Error('--example 仅接受 compress、text、ai、unit、all');
  }
  return examples.filter((id) => values.includes('all') || values.includes(id));
}

function readBrief(value) {
  if (value === undefined) return undefined;
  const entry = stat(value);
  if (entry && !entry.isFile() && !entry.isSymbolicLink())
    throw new Error('--brief 文件路径必须指向普通文件');
  if (entry?.isSymbolicLink() && !stat(realpathSync(value))?.isFile())
    throw new Error('--brief 文件路径必须指向普通文件');
  return entry ? readFileSync(value, 'utf8') : value;
}

function upstreamOf(source) {
  const url =
    git(source, ['remote', 'get-url', 'upstream'], true) ??
    git(source, ['remote', 'get-url', 'origin'], true);
  if (!url) return source;
  // Keep repository identity without HTTP credentials or query tokens.
  if (/^https?:\/\//i.test(url)) {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.href;
  }
  return /^https?:/i.test(url) ? source : url;
}

function ownsGit(target) {
  return (
    stat(join(target, '.git'))?.isDirectory() &&
    git(target, ['rev-parse', '--show-toplevel'], true) === target &&
    git(target, ['rev-parse', '--absolute-git-dir'], true) ===
      join(target, '.git')
  );
}

function validateName(name) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name ?? '') || name.length > 63) {
    throw new Error('--name 必须是 1–63 位小写字母、数字或连字符组成的 slug');
  }
}

function selectNew(source, options) {
  validateName(options.name);
  const selected = selections(options.example);
  const required = selected.includes('ai')
    ? 'saas'
    : selected.includes('text')
      ? 'server'
      : 'light';
  const preset = options.preset ?? required;
  if (!presets.includes(preset))
    throw new Error('--preset 仅接受 light、server、saas');
  if (presets.indexOf(preset) < presets.indexOf(required)) {
    throw new Error(`所选示例至少需要 ${required} 预设`);
  }
  if (options['init-db'] && preset !== 'saas')
    throw new Error('--init-db 只用于全新 SaaS 子站');
  const baseline = git(source, ['rev-parse', '--verify', 'HEAD^{commit}']);
  for (const id of selected) {
    if (
      git(
        source,
        ['cat-file', '-t', `${baseline}:examples/${id}/src`],
        true
      ) !== 'tree'
    ) {
      throw new Error(`模板基线缺少示例 examples/${id}/src`);
    }
  }
  return {
    version: 1,
    initializeDatabase: Boolean(options['init-db']),
    name: options.name,
    preset,
    examples: selected,
    baseline,
    upstream: upstreamOf(source),
    source,
    brief: readBrief(options.brief),
    completed: [],
  };
}

function selectResume(source, target, options) {
  if (!ownsGit(target)) throw new Error('目标目录缺少独立的子站 Git 仓库');
  const state = readJson(target, stateFile);
  if (
    state?.version !== 1 ||
    state.source !== source ||
    !/^[a-f0-9]{40,64}$/.test(state.baseline ?? '') ||
    !Array.isArray(state.examples) ||
    !Array.isArray(state.completed) ||
    !presets.includes(state.preset)
  ) {
    throw new Error('目标目录缺少本模板的创建记录');
  }
  if (
    (options['init-db'] && !state.initializeDatabase) ||
    (options.name !== undefined && options.name !== state.name) ||
    (options.preset !== undefined && options.preset !== state.preset) ||
    (options.example &&
      json(selections(options.example)) !== json(state.examples)) ||
    (options.brief !== undefined && readBrief(options.brief) !== state.brief)
  ) {
    throw new Error('--resume 的参数必须与原创建任务相同');
  }
  return state;
}

function checkout(target, state) {
  const head = git(target, ['rev-parse', '--verify', 'HEAD'], true);
  if (head === null) {
    git(target, ['fetch', '--no-tags', '--', state.source, state.baseline]);
    git(target, [
      'checkout',
      '--no-overwrite-ignore',
      '-b',
      'main',
      state.baseline,
    ]);
  } else if (head !== state.baseline && !hasBaselineCommit(target, state)) {
    throw new Error('Git HEAD 已变更，无法继续模板 checkout');
  }
  if (
    !git(target, ['rev-parse', '--verify', 'refs/remotes/upstream/main'], true)
  ) {
    git(target, [
      'update-ref',
      'refs/remotes/upstream/main',
      state.baseline,
      '',
    ]);
  }
  const current = git(target, ['remote', 'get-url', 'upstream'], true);
  if (current === null) {
    git(target, ['remote', 'add', '--', 'upstream', state.upstream]);
  } else if (current !== state.upstream) {
    throw new Error('现有 upstream 与原创建任务不一致');
  }
  git(target, [
    'config',
    'remote.upstream.pushurl',
    'disabled://template-upstream',
  ]);
}

function hasBaselineCommit(target, state) {
  return (
    git(
      target,
      ['log', '-1', '--format=%(trailers:key=Template-sync,valueonly)', 'HEAD'],
      true
    ) === state.baseline &&
    git(target, ['rev-parse', 'HEAD^'], true) === state.baseline
  );
}

function commitBaseline(target, state, files) {
  if (hasBaselineCommit(target, state)) return;
  if (git(target, ['rev-parse', 'HEAD']) !== state.baseline) {
    throw new Error('Git HEAD 已变更，无法记录子站基线');
  }
  git(target, ['add', '--', ...files]);
  git(target, [
    '-c',
    'user.name=Site Scaffold',
    '-c',
    'user.email=site-scaffold@users.noreply.github.com',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--only',
    '--allow-empty',
    '-m',
    '初始化子站',
    '-m',
    `Template-sync: ${state.baseline}`,
    '--',
    ...files,
  ]);
}

function exampleFiles(target, dir) {
  return readdirSync(safePath(target, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return exampleFiles(target, file);
      if (!entry.isFile()) throw new Error(`示例必须由普通文件构成: ${file}`);
      return [file];
    }
  );
}

function populate(target, state) {
  const files = new Map();
  for (const id of state.examples) {
    const source = `examples/${id}/src`;
    for (const file of exampleFiles(target, source)) {
      const dest = file.slice(source.length - 3);
      if (files.has(dest)) throw new Error(`示例文件相互覆盖: ${dest}`);
      files.set(dest, localFile(target, file));
    }
  }
  files.set(
    productFile,
    Buffer.from(
      json({
        name: state.name,
        preset: state.preset,
        examples: state.examples,
        overrides: {},
      })
    )
  );
  files.set(
    baselineFile,
    Buffer.from(
      json({
        name: state.name,
        templateCommit: state.baseline,
        upstream: state.upstream,
      })
    )
  );
  const design = createSiteDesign(state.name, state.examples);
  for (const [file, content] of Object.entries(design)) {
    if (files.has(file)) throw new Error(`示例文件与设计文件相互覆盖: ${file}`);
    files.set(file, Buffer.from(content));
  }
  if (state.brief !== undefined && localFile(target, briefFile) === null) {
    saveFile(target, briefFile, state.brief, 0o600);
  }

  for (const [file, desired] of files) {
    const current = localFile(target, file);
    if (current?.equals(desired)) continue;
    if (current) {
      const mode = git(target, ['ls-tree', state.baseline, '--', file]);
      const pristine =
        mode.startsWith('100') &&
        git(target, ['hash-object', '--', file]) ===
          mode.split(' ')[2].split('\t')[0];
      if (!pristine)
        throw new Error(`子站文件已被修改，创建流程不会覆盖: ${file}`);
    }
  }
  for (const [file, desired] of files) {
    if (!localFile(target, file)?.equals(desired))
      saveFile(target, file, desired);
  }
  commitBaseline(target, state, [...files.keys()]);
}

function dotenv(content) {
  return new Map(
    content.split(/\r?\n/).flatMap((line) => {
      const item = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      return item
        ? [[item[1], item[2].trim().replace(/^(['"])(.*)\1$/, '$2')]]
        : [];
    })
  );
}

function devSettings(target, state) {
  for (const file of ['.env.local', '.env.development.local', '.env']) {
    if (stat(join(target, file)))
      throw new Error(`发现额外环境配置 ${file}，创建流程已停止`);
  }
  const path = '.env.development';
  const content = localFile(target, path)?.toString();
  if (content === undefined) throw new Error('缺少子站 .env.development');
  const env = dotenv(content);
  if (
    state.preset === 'saas' &&
    (env.get('DATABASE_PROVIDER') !== 'sqlite' ||
      env.get('DATABASE_URL') !== 'file:data/local.db' ||
      !env.get('AUTH_SECRET') ||
      !env.get('CONFIG_ENCRYPTION_KEY'))
  ) {
    throw new Error('子站开发环境须使用独立 SQLite 文件及本地密钥');
  }
  if (
    state.preset !== 'saas' &&
    ['DATABASE_URL', 'AUTH_SECRET', 'CONFIG_ENCRYPTION_KEY'].some((key) =>
      env.has(key)
    )
  ) {
    throw new Error('light 和 server 预设无需数据库及认证密钥');
  }
  const database =
    state.preset === 'saas'
      ? { DATABASE_PROVIDER: 'sqlite', DATABASE_URL: 'file:data/local.db' }
      : { DATABASE_PROVIDER: 'sqlite', DATABASE_URL: '' };
  if (state.preset === 'saas') safePath(target, 'data/local.db');
  return { content, env, database };
}

function setEnv(source, values, omit = []) {
  const lines = source.split(/\r?\n/).filter((line) => {
    const name = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=/)?.[1];
    return !Object.hasOwn(values, name) && !omit.includes(name);
  });
  return `${lines.join('\n').trimEnd()}\n\n${Object.entries(values)
    .map(([key, val]) => `${key}=${val}`)
    .join('\n')}\n`;
}

async function configure(target, state) {
  if (localFile(target, '.env.development') === null) {
    const port = await choosePort(3000);
    const url = `http://127.0.0.1:${port}`;
    const example = localFile(target, '.env.example')?.toString() ?? '';
    const env = setEnv(
      example,
      {
        VITE_APP_NAME: state.name,
        VITE_APP_DESCRIPTION: state.name + ' tools',
        VITE_APP_URL: url,
        ...(state.preset === 'saas' && {
          AUTH_URL: url,
          AUTH_COOKIE_PREFIX: state.name,
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL: 'file:data/local.db',
          AUTH_SECRET: randomBytes(32).toString('base64'),
          CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        }),
      },
      [
        'DATABASE_PROVIDER',
        'DATABASE_URL',
        'AUTH_SECRET',
        'CONFIG_ENCRYPTION_KEY',
      ]
    );
    if (
      git(target, ['check-ignore', '--', '.env.development'], true) === null
    ) {
      throw new Error('子站 .gitignore 未排除环境密钥文件');
    }
    saveFile(target, '.env.development', env, 0o600);
  }
  devSettings(target, state);
}

async function preview(target, state) {
  const { content, env, database } = devSettings(target, state);
  const current = env.get('VITE_APP_URL');
  const match = current?.match(/^http:\/\/127\.0\.0\.1:(\d+)$/);
  if (!match || (state.preset === 'saas' && env.get('AUTH_URL') !== current))
    throw new Error('子站预览 URL 已被修改');
  const port = await choosePort(Number(match[1]));
  const url = `http://127.0.0.1:${port}`;
  if (url !== current) {
    saveFile(
      target,
      '.env.development',
      setEnv(content, {
        VITE_APP_URL: url,
        ...(state.preset === 'saas' && { AUTH_URL: url }),
      }),
      0o600
    );
  }
  if (
    stat(join(target, 'paraglide.config.ts')) &&
    !stat(join(target, 'src/paraglide/runtime.js'))
  ) {
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        "import { compile } from '@inlang/paraglide-js'; import { paraglideOptions } from './paraglide.config.ts'; await compile(paraglideOptions);",
      ],
      { cwd: target, env: appEnv(), stdio: 'pipe' }
    );
  }
  state.preview = await launch(target, port, database);
}

function install(target, state) {
  const { database } = devSettings(target, state);
  const output = openSync(
    safePath(target, installLog),
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_APPEND |
      constants.O_NOFOLLOW,
    0o600
  );
  try {
    execFileSync('pnpm', ['install', '--frozen-lockfile'], {
      cwd: target,
      env: { ...appEnv(), ...database },
      stdio: ['ignore', output, output],
    });
  } finally {
    closeSync(output);
  }
}

function initializeDatabase(target, state) {
  devSettings(target, state);
  const destination = safePath(target, 'data/local.db');
  if (stat(destination)) throw new Error('已有本地数据库，拒绝覆盖');
  const dir = mkdtempSync(join(target, 'data', '.init-'));
  const file = join(dir, 'local.db');
  try {
    const env = {
      ...appEnv(),
      DATABASE_PROVIDER: 'sqlite',
      DATABASE_URL: 'file:' + file,
    };
    const run = (args) =>
      execFileSync(process.execPath, args, { cwd: target, env, stdio: 'pipe' });
    run([
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      '--schema=./src/config/db/schema.sqlite.ts',
      '--url=' + env.DATABASE_URL,
    ]);
    run(['--import', 'tsx', 'scripts/init-rbac.ts']);
    copyFileSync(file, destination, constants.COPYFILE_EXCL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function toolVersion(command) {
  try {
    return execFileSync(command, ['--version'], {
      env: appEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

function supportedNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return (
    (major === 20 && minor >= 19) ||
    (major === 22 && minor >= 12) ||
    major >= 23
  );
}

export async function createSite(source, options) {
  if (!options.dir) validateName(options.name);
  const { target, ancestor } = canonicalTarget(
    options.dir ??
      join(homedir(), 'Desktop', 'Projects', 'Commercial', options.name)
  );
  if (isInside(source, target) || isInside(target, source))
    throw new Error('子站目录必须与模板目录独立');
  if (options.resume) {
    if (git(dirname(target), ['rev-parse', '--git-dir'], true)) {
      throw new Error('子站目录不能位于另一个 Git 仓库内');
    }
  } else if (stat(target) || git(ancestor, ['rev-parse', '--git-dir'], true)) {
    throw new Error('子站目录必须尚不存在，且不能位于另一个 Git 仓库内');
  }

  const state = options.resume
    ? selectResume(source, target, options)
    : selectNew(source, options);
  const steps = [
    'checkout',
    'product',
    'environment',
    'dependencies',
    ...(state.initializeDatabase ? ['database'] : []),
    'preview',
  ];
  const summary = {
    name: state.name,
    directory: target,
    preset: state.preset,
    examples: state.examples,
    templateCommit: state.baseline,
    ...(state.brief !== undefined && { brief: briefFile }),
  };
  if (options['dry-run']) {
    return {
      ...summary,
      dryRun: true,
      hasBrief: state.brief !== undefined,
      steps: steps.filter(
        (step) =>
          !state.completed.includes(step) &&
          (step !== 'preview' || !options['no-start'])
      ),
    };
  }
  if (!supportedNode() || !toolVersion('pnpm')) {
    throw new Error(
      '需要可运行 Vite 8 的 Node.js 及 pnpm，请先运行 site doctor'
    );
  }

  if (!options.resume) {
    mkdirSync(dirname(target), { recursive: true });
    mkdirSync(target);
    git(target, ['init', '--template=', '-b', 'main']);
    saveFile(target, stateFile, json(state), 0o600);
  }

  const lock = safePath(target, '.git/site-create.lock');
  const previous = stat(lock) ? Number(readFileSync(lock, 'utf8')) : 0;
  if (previous && !isRunning(previous)) rmSync(lock);
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('该子站已有创建流程在运行');
  }
  try {
    // Disk state can advance while a resume command is acquiring the lock.
    const current = readJson(target, stateFile);
    Object.assign(state, current);
    const actions = {
      checkout: () => checkout(target, state),
      product: () => populate(target, state),
      environment: () => configure(target, state),
      dependencies: () => install(target, state),
      database: () => initializeDatabase(target, state),
      preview: () => preview(target, state),
    };
    for (const step of steps) {
      if (step === 'preview') {
        if (options['no-start'] || (await localPreview(state.preview)))
          continue;
      } else if (state.completed.includes(step)) continue;
      try {
        await actions[step]();
        if (!state.completed.includes(step)) state.completed.push(step);
        saveFile(target, stateFile, json(state), 0o600);
      } catch (error) {
        const detail =
          step === 'dependencies'
            ? `pnpm install --frozen-lockfile 失败，请查看 ${installLog}`
            : error.message;
        throw new Error(
          `${step}：${detail}。修复后对该目录使用 create --resume 续跑`,
          { cause: error }
        );
      }
    }
  } finally {
    rmSync(lock);
  }
  return {
    ...summary,
    completed: state.completed,
    preview: (await localPreview(state.preview)) ? state.preview : null,
  };
}

export async function inspectSite(source, path, command, summary = false) {
  const { target } = canonicalTarget(path ?? source);
  if (!stat(target)?.isDirectory()) throw new Error('站点目录不存在');
  const baseline = readJson(target, baselineFile);
  const product = readJson(target, productFile);
  const state = ownsGit(target) ? readJson(target, stateFile) : null;
  const info = {
    directory: target,
    name: baseline?.name ?? state?.name ?? null,
    preset: product?.preset ?? state?.preset ?? null,
    examples: product?.examples ?? state?.examples ?? [],
    templateCommit: baseline?.templateCommit ?? state?.baseline ?? null,
    completed: state?.completed ?? [],
    preview:
      !summary && (await localPreview(state?.preview)) ? state.preview : null,
  };
  if (product) {
    try {
      const flags = resolveCapabilities(product);
      if (
        !Array.isArray(info.examples) ||
        (info.examples.includes('ai') && (!flags.ai || !flags.credits)) ||
        (info.examples.includes('text') && !flags.serverApi)
      )
        throw new Error('Invalid site examples');
      info.capabilities = flags;
    } catch {
      throw new Error('站点预设或能力依赖无效，请检查 src/product/site.json');
    }
  }
  if (command === 'info') return info;
  const schema = localFile(target, 'src/config/db/schema.ts')?.toString();
  const missingExports = (names) =>
    schema === undefined
      ? []
      : names.filter(
          (name) =>
            !new RegExp('^\\s*export\\s+const\\s+' + name + '\\s*=', 'm').test(
              schema
            )
        );
  const missingSchemaExports = missingExports([
    'taskRun',
    'taskEvent',
    'taskRequest',
  ]);
  const missingGuestSchemaExports = missingExports([
    'guestSession',
    'guestIdentity',
    'guestVerification',
    'promotionCampaign',
    'promotionUsage',
    'promotionReservation',
    'promotionBudget',
    'riskEvent',
    'riskRule',
  ]);
  const staleSchema =
    missingSchemaExports.length > 0 || missingGuestSchemaExports.length > 0;
  const checks = {
    node: process.version,
    workingSchema:
      schema === undefined ? 'missing' : staleSchema ? 'review' : 'present',
    missingSchemaExports,
    missingGuestSchemaExports,
    ...(staleSchema && {
      schemaAdvice:
        '工作副本缺少任务或访客相关表导出，请按 UPGRADING.md 对照方言模板并保留站点定制。此检查未连接数据库。',
    }),
    config: !!product,
    exampleRoutes: info.examples.every(
      (id) =>
        examples.includes(id) &&
        !!stat(join(target, 'src/routes/tools', id + '.tsx'))
    ),
    sqliteFile: !!stat(join(target, 'data/local.db')),
    git: toolVersion('git'),
    pnpm: toolVersion('pnpm'),
    dependencies: !!stat(join(target, 'node_modules')),
    localEnvironment: !!stat(join(target, '.env.development')),
  };
  return {
    ...info,
    ready:
      supportedNode() &&
      !!checks.git &&
      !!checks.pnpm &&
      checks.dependencies &&
      checks.config &&
      checks.exampleRoutes &&
      !staleSchema,
    checks,
  };
}
