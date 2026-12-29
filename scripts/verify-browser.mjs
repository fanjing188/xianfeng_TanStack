import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

import { resolveCapabilities } from '../src/lib/capability-dependencies.mjs';
import { createSiteDesign } from './site-design.mjs';
import { appEnv, choosePort, localPreview } from './site-local-dev.mjs';
import { verifyPublicConfig } from './verify-public-config.mjs';
import { copyWorkingTree } from './working-copy.mjs';

const readSite = () =>
  JSON.parse(readFileSync('src/product/site.json', 'utf8'));
async function runProfile(browser, profile, output) {
  const cwd = mkdtempSync(join(tmpdir(), 'tool-verify-'));
  const port = await choosePort(0);
  const origin = 'http://127.0.0.1:' + port;
  const log = openSync(join(output, profile.name + '.log'), 'w');
  let child;
  try {
    copyWorkingTree(cwd);
    const preview =
      profile.name === 'light' ||
      (profile.name === 'current' && readSite().preset !== 'legacy');
    if (preview) {
      execFileSync(
        'pnpm',
        ['install', '--offline', '--frozen-lockfile', '--ignore-scripts'],
        { cwd, env: appEnv(), stdio: ['ignore', log, log] }
      );
    } else {
      mkdirSync(join(cwd, 'node_modules'));
      for (const entry of readdirSync('node_modules')) {
        if (entry.startsWith('.') && entry !== '.bin') continue;
        symlinkSync(
          resolve('node_modules', entry),
          join(cwd, 'node_modules', entry),
          'junction'
        );
      }
    }
    copyFileSync(
      join(cwd, 'src/config/db/schema.sqlite.ts'),
      join(cwd, 'src/config/db/schema.ts')
    );
    let palette;
    if (profile.fixture) {
      const design = createSiteDesign(profile.name, profile.examples);
      for (const [file, content] of Object.entries(design))
        writeFileSync(join(cwd, file), content);
      palette = [
        ...design['src/product/design.css'].matchAll(/--primary:\s*([^;]+);/g),
      ].map((match) => match[1]);
      for (const id of profile.examples)
        cpSync(join(cwd, 'examples', id, 'src'), join(cwd, 'src'), {
          recursive: true,
          force: false,
          errorOnExist: true,
        });
      writeFileSync(
        join(cwd, 'src/product/site.json'),
        JSON.stringify({
          preset: profile.preset,
          examples: profile.examples,
          overrides: {},
        })
      );
    }
    const site = readSite();
    const demo = !profile.fixture && !site.name && site.preset === 'legacy';
    const brand = demo ? 'xianfeng_Tanstack' : site.name || 'Tool Lab';
    const env = {
      ...appEnv(),
      GUEST_IP_HEADER: 'x-real-ip',
      NODE_ENV: 'production',
      VITE_APP_URL: origin,
      VITE_APP_NAME: brand,
      VITE_APP_DESCRIPTION: 'Small tools for everyday tasks',
      HOST: '127.0.0.1',
      PORT: String(port),
    };
    const run = (args) =>
      execFileSync(process.execPath, args, {
        env,
        cwd,
        stdio: ['ignore', log, log],
      });
    mkdirSync(join(cwd, 'data'), { recursive: true });
    const dbPath = join(cwd, 'data/local.db');
    if (profile.database) {
      Object.assign(env, {
        DATABASE_PROVIDER: 'sqlite',
        DATABASE_URL: 'file:' + dbPath,
        AUTH_URL: origin,
        AUTH_SECRET: randomBytes(32).toString('hex'),
        CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      });
      run([
        'node_modules/drizzle-kit/bin.cjs',
        'push',
        '--dialect=sqlite',
        '--schema=./src/config/db/schema.sqlite.ts',
        '--url=' + env.DATABASE_URL,
        '--force',
      ]);
    }
    console.log('Building isolated browser profile', profile.name);
    run(['node_modules/vite/bin/vite.js', 'build']);
    run(['node_modules/typescript/bin/tsc', '--noEmit']);
    child = spawn(process.execPath, ['.output/server/index.mjs'], {
      cwd,
      env,
      stdio: ['ignore', log, log],
    });
    for (let n = 0; n < 100; n++) {
      if (child.exitCode !== null) throw new Error('Server stopped early');
      if (
        await fetch(origin + '/robots.txt', {
          signal: AbortSignal.timeout(1000),
        })
          .then((r) => r.ok)
          .catch(() => false)
      )
        break;
      await delay(100);
    }
    for (const [path, accept, status] of [
      ['/', 'application/json', 406],
      ['/zh', 'application/json', 406],
      ['/', 'text/html;q=0, */*', 406],
      ['/', 'text/*', 200],
      ['/', 'application/json, text/html;q=0.8', 200],
      ['/', '*/*', 200],
    ]) {
      const response = await fetch(origin + path, { headers: { accept } });
      assert.equal(response.status, status, path + ' ' + accept);
      assert.match(response.headers.get('vary') ?? '', /\bAccept\b/i);
      if (status === 200)
        assert.match(response.headers.get('content-type') ?? '', /text\/html/);
      await response.body?.cancel();
    }
    if (profile.name === 'mixed') await verifyPublicConfig(browser, origin);
    if (profile.name === 'mixed') {
      const response = await fetch(origin + '/api/guest?utm_source=internal', {
        headers: { accept: 'application/json' },
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).code, 0);
      assert(
        !response.headers
          .getSetCookie()
          .some((v) => v.startsWith('utm_source='))
      );
    }
    for (const path of ['/sitemap.xml', '/llms.txt', '/llms-full.txt']) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200, path);
      const body = await response.text();
      for (const slug of ['/privacy-policy', '/terms-of-service']) {
        for (const prefix of ['', '/zh']) {
          assert(
            body.includes(origin + prefix + slug),
            path + ' omits ' + prefix + slug
          );
        }
      }
      if (!demo)
        assert(
          !/xianfeng[_-]tanstack/i.test(body),
          path + ' exposes template metadata'
        );
      assert(
        !body.includes('/dev/design'),
        path + ' lists development preview'
      );
      for (const tool of profile.registered ?? []) {
        const urls =
          path === '/sitemap.xml'
            ? [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
                (match) => match[1]
              )
            : [...body.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map(
                (match) => match[1]
              );
        assert.equal(
          urls.includes(origin + tool.path),
          tool.public && tool.indexable,
          path + ' ' + tool.path
        );
      }
      for (const id of profile.examples)
        assert(
          !body.includes('/tools/' + id + ')') &&
            !body.includes('/tools/' + id + '</loc>'),
          path + ' includes demo'
        );
      if (!profile.database)
        assert(!body.includes('/pricing') && !body.includes('/blog'));
    }
    const discoveryFiles = await Promise.all(
      ['/sitemap.xml', '/llms.txt', '/llms-full.txt'].map(async (path) =>
        (await fetch(origin + path)).text()
      )
    );
    const paths = ['/terms-of-service', '/privacy-policy'];
    if (discoveryFiles[0].includes(origin + '/pricing</loc>'))
      paths.push('/pricing');
    if (discoveryFiles[0].includes(origin + '/blog</loc>')) paths.push('/blog');
    for (const path of paths) {
      for (const prefix of ['', '/zh']) {
        const url = origin + prefix + path;
        assert(
          discoveryFiles.every((doc) => doc.includes(url)),
          url
        );
        const response = await fetch(url, { redirect: 'manual' });
        assert.equal(response.status, 200, url);
        const html = await response.text();
        const links = html.match(/<link\b[^>]*>/gi) ?? [];
        const canonicals = links.filter((tag) => /rel="canonical"/i.test(tag));
        assert.equal(canonicals.length, 1, url);
        assert(canonicals[0].includes('href="' + url + '"'), url);
        for (const lang of ['en', 'zh', 'x-default']) {
          const localized = origin + (lang === 'zh' ? '/zh' : '') + path;
          assert(
            links.some(
              (tag) =>
                tag.toLowerCase().includes('hreflang="' + lang + '"') &&
                tag.includes('href="' + localized + '"')
            ),
            localized
          );
        }
      }
    }
    if (!profile.database)
      for (const path of [
        '/sign-in',
        '/zh/settings',
        '/admin',
        '/api/auth/get-session',
        '/api/payment/checkout',
        '/api/user/current',
        '/api/config/public',
      ]) {
        assert.equal(
          (await fetch(origin + path, { redirect: 'manual' })).status,
          404,
          path
        );
      }
    if (demo || profile.name === 'mixed') {
      const article = await fetch(origin + '/blog/what-is-xianfeng-tanstack');
      assert.equal(
        article.status,
        demo ? 200 : 404,
        'Template article visibility'
      );
    }
    for (const path of ['/dev/design', '/zh/dev/design']) {
      assert.equal(
        (await fetch(origin + path, { redirect: 'manual' })).status,
        404,
        path
      );
    }
    let operator;
    for (const width of [1440, 768, 375]) {
      const dark = width === 768;
      const context = await browser.newContext({
        colorScheme: dark ? 'dark' : 'light',
        reducedMotion: width === 375 ? 'reduce' : 'no-preference',
        viewport: { width, height: width === 375 ? 812 : 960 },
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = [],
        requests = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        requests.push([route.request().method(), url.pathname]);
        if (url.origin !== origin) return route.abort();
        return route.continue();
      });
      const visit = async (path, label) => {
        const response = await page.goto(origin + path, {
          waitUntil: 'networkidle',
        });
        assert.equal(response?.status(), 200, path);
        assert.doesNotMatch(
          response.headers()['x-powered-by'] || '',
          /xianfeng[_-]tanstack/i
        );
        if (label === 'home' && demo)
          await expect(page.locator('body')).toContainText(brand);
        if (!demo) {
          const labels = await page.evaluate(() =>
            [
              document.title,
              document.body.innerText,
              ...Array.from(
                document.querySelectorAll('meta[content]'),
                (node) => node.getAttribute('content')
              ),
            ].join(' ')
          );
          assert.doesNotMatch(
            labels,
            /xianfeng[_-]tanstack/i,
            path + ' exposes template branding'
          );
        }
        if (profile.fixture || readSite().preset !== 'legacy') {
          const invalid = await page.evaluate(() => {
            const style = getComputedStyle(document.documentElement);
            return [
              'primary',
              'primary-foreground',
              'background',
              'foreground',
              'ring',
              'radius',
            ].filter(
              (name) =>
                !CSS.supports(
                  name === 'radius' ? 'border-radius' : 'color',
                  style.getPropertyValue('--' + name).trim()
                )
            );
          });
          assert.deepEqual(
            invalid,
            [],
            'Invalid design values at ' + path + ' ' + invalid.join(', ')
          );
        }
        if (palette) {
          assert(
            await page.evaluate(
              ({ color, dark }) => {
                const root = document.documentElement;
                const probe = document.createElement('div');
                document.body.append(probe);
                probe.style.color = color;
                const expected = getComputedStyle(probe).color;
                probe.style.color = 'var(--primary)';
                const matches = getComputedStyle(probe).color === expected;
                probe.remove();
                return matches && root.classList.contains('dark') === dark;
              },
              { color: palette[Number(dark)], dark }
            ),
            'Product palette mismatch ' + path + ' ' + width
          );
        }
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1
          ),
          'overflow ' + path
        );
        await page.screenshot({
          path: join(output, profile.name + '-' + width + '-' + label + '.png'),
        });
      };
      try {
        await visit(width === 375 ? '/zh' : '/', 'home');
        for (const tool of profile.registered ?? []) {
          if (!tool.public || profile.examples.includes(tool.id)) continue;
          const path = (width === 375 ? '/zh' : '') + tool.path;
          await visit(path, tool.id);
          await expect(page.locator('h1').first()).toBeVisible();
          await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
            'href',
            origin + path
          );
          await expect(page.locator('link[hreflang=zh]')).toHaveAttribute(
            'href',
            origin + '/zh' + tool.path
          );
          if (!tool.indexable)
            await expect(page.locator('meta[name=robots]')).toHaveAttribute(
              'content',
              'noindex'
            );
        }
        for (const id of profile.examples) {
          const path = (width === 375 ? '/zh' : '') + '/tools/' + id;
          await visit(path, id);
          await expect(page.getByTestId('tool-' + id)).toBeVisible();
          if (id === 'unit') {
            const faq = page.locator('details').filter({
              hasText:
                width === 375 ? '支持哪些单位' : 'Which units can I convert',
            });
            await faq.locator('summary').click();
            await expect(faq.locator('p')).toBeVisible();
            const head = await page
              .locator('script[type="application/ld+json"]')
              .allTextContents();
            assert(
              !head.some((item) => JSON.parse(item)['@type'] === 'FAQPage')
            );
          }
          await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
            'href',
            origin + path
          );
          await expect(page.locator('meta[name=robots]')).toHaveAttribute(
            'content',
            'noindex'
          );
          await expect(page.locator('link[hreflang=zh]')).toHaveAttribute(
            'href',
            origin + '/zh/tools/' + id
          );
          const input = page.getByTestId('tool-input'),
            submit = page.getByTestId('tool-submit'),
            result = page.getByTestId('tool-result');
          if (id === 'unit') {
            await input.fill('2500');
            await expect(result).toContainText('2.5');
            await input.fill('bad');
            await expect(page.getByTestId('tool-error')).toBeVisible();
          }
          if (id === 'text') {
            await input.fill('Hello world');
            await submit.click();
            await expect(result).toContainText('11');
          }
          if (id === 'compress') {
            const data = await page.evaluate(() => {
              const canvas = document.createElement('canvas');
              canvas.width = 400;
              canvas.height = 240;
              const ctx = canvas.getContext('2d');
              ctx.fillStyle = 'blue';
              ctx.fillRect(0, 0, 400, 240);
              return canvas.toDataURL().split(',')[1];
            });
            const before = requests.length;
            await input.setInputFiles({
              name: 'image.png',
              mimeType: 'image/png',
              buffer: Buffer.from(data, 'base64'),
            });
            await submit.click();
            const [download] = await Promise.all([
              page.waitForEvent('download'),
              page.getByTestId('tool-download').click(),
            ]);
            assert.equal(await download.failure(), null);
            assert.deepEqual(
              requests.slice(before),
              [],
              'unexpected requests during compression'
            );
          }
          if (id === 'ai')
            operator = await verifyAi(page, context, origin, dbPath);
          assert(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1
            ),
            'result overflow ' + id
          );
        }
        if (!profile.database)
          assert.deepEqual(
            requests.filter(
              ([, path]) =>
                path.startsWith('/api/') && !path.startsWith('/api/tools/')
            ),
            []
          );
        assert.deepEqual(errors, []);
      } catch (error) {
        await page
          .screenshot({ path: join(output, profile.name + '-failure.png') })
          .catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }
    if (profile.fixture) {
      const page = await browser.newPage();
      try {
        await page.route('**/*', (route) =>
          new URL(route.request().url()).origin === origin
            ? route.continue()
            : route.abort()
        );
        const response = await page.goto(origin + '/privacy-policy');
        assert.equal(response?.status(), 200);
        await expect(page.locator('link[data-product-design]')).toHaveCount(0);
      } finally {
        await page.close();
      }
    }
    if (profile.name === 'mixed')
      await verifyVisitors(browser, origin, dbPath, output, operator);
    if (!profile.database)
      assert(!existsSync(dbPath), 'Unexpected SQLite fallback');
    if (preview) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
      child = spawn(
        process.execPath,
        [
          'node_modules/vite/bin/vite.js',
          'dev',
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '--strictPort',
        ],
        {
          cwd,
          env: { ...env, NODE_ENV: 'development' },
          stdio: ['ignore', log, log],
        }
      );
      await verifyDesignPreview(browser, origin, output, child);
    }
    console.log('Verified', profile.name, '1440px, 768px and 375px');
  } finally {
    if (child && child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    closeSync(log);
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function verifyBrowser(mode) {
  const site = readSite();
  const profiles = [
    {
      name: 'current',
      examples: site.examples ?? [],
      registered: JSON.parse(
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            '--input-type=module',
            '-e',
            "import {tools} from './src/product/tools.ts'; console.log(JSON.stringify(tools.map(({id,path,public:visible,indexable})=>({id,path,public:visible,indexable}))))",
          ],
          { encoding: 'utf8', env: appEnv() }
        )
      ),
      database: resolveCapabilities(site).database,
    },
  ];
  if (site.preset === 'legacy' && mode !== 'product')
    profiles.push(
      {
        name: 'light',
        fixture: true,
        preset: 'light',
        examples: ['compress', 'unit'],
        database: false,
      },
      {
        name: 'server',
        fixture: true,
        preset: 'server',
        examples: ['text'],
        database: false,
      },
      {
        name: 'mixed',
        fixture: true,
        preset: 'saas',
        examples: ['unit', 'text', 'ai', 'compress'],
        database: true,
      }
    );
  const output = resolve('.verify', mode);
  mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    const selected = profiles.filter(
      (p) =>
        mode !== 'ui' ||
        !process.env.VERIFY_PROFILE ||
        p.name === process.env.VERIFY_PROFILE
    );
    assert(selected.length, 'Unknown browser profile');
    for (const profile of selected) await runProfile(browser, profile, output);
  } finally {
    await browser.close();
  }
}

async function verifyAi(page, context, origin, dbPath) {
  const { createClient } = await import('@libsql/client');
  const db = createClient({ url: 'file:' + dbPath });
  try {
    await expect(page.getByTestId('tool-sign-in')).toBeVisible();
    const email = randomBytes(10).toString('hex') + '@example.com';
    const ip = '192.0.2.' + (1 + (page.viewportSize().width % 250));
    const response = await context.request.post(
      origin + '/api/auth/sign-up/email',
      {
        headers: { origin, 'x-forwarded-for': ip },
        data: {
          email,
          name: 'Tool tester',
          password: randomBytes(16).toString('hex'),
        },
      }
    );
    assert(response.ok(), 'Local signup failed: ' + response.status());
    const { user } = await response.json();
    const sessions = await db.execute({
      sql: 'SELECT ip_address FROM session WHERE user_id=?',
      args: [user.id],
    });
    assert.equal(
      sessions.rows[0]?.ip_address,
      ip,
      'signup must validate the proxy IP in the production bundle'
    );
    const token = randomBytes(16).toString('hex');
    await db.execute({
      sql: "INSERT INTO credit (id,user_id,transaction_no,transaction_type,credits,remaining_credits,status) VALUES (?,?,?,'grant',2,2,'active')",
      args: [token, user.id, token],
    });
    const balance = async () =>
      Number(
        (
          await db.execute({
            sql: "SELECT SUM(remaining_credits) AS n FROM credit WHERE user_id=? AND transaction_type='grant' AND status='active'",
            args: [user.id],
          })
        ).rows[0].n
      );
    const initial = await balance();
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('tool-input').fill('Test landscape');
    await page.getByTestId('tool-submit').click();
    const image = page.getByTestId('tool-result').locator('img');
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((img) => img.naturalWidth))
      .toBeGreaterThan(0);
    assert.equal(await balance(), initial - 1);
    await delay(250);
    const anonymous = await fetch(
      new URL(await image.getAttribute('src'), origin)
    );
    assert.equal(anonymous.status, 401);
    await delay(1100);
    await page.getByTestId('tool-simulate-failure').check();
    await page.getByTestId('tool-submit').click();
    await expect(page.getByTestId('tool-error')).toContainText(/returned|返还/);
    assert.equal(await balance(), initial - 1);
    // The accepted task must survive closing the originating page. Check the
    // fixture database directly so no status request can advance the task.
    await delay(1100);
    const background = await context.newPage();
    await background.goto(origin + '/tools/ai', { waitUntil: 'networkidle' });
    await background.getByTestId('tool-input').fill('Background fixture');
    await background.getByTestId('tool-submit').click();
    await background
      .getByText('Run in background & start another', { exact: true })
      .click();
    await expect(background.getByTestId('tool-input')).toHaveValue(
      'Background fixture'
    );
    await expect(background.getByTestId('tool-submit')).toBeEnabled();
    await background.close();
    await expect
      .poll(
        async () =>
          Number(
            (
              await db.execute({
                sql: "select count(*) as n from ai_task where user_id=? and status='success'",
                args: [user.id],
              })
            ).rows[0].n
          ),
        { timeout: 12000 }
      )
      .toBe(2);
    assert.equal(await balance(), initial - 2);
    const history = await context.newPage();
    await history.goto(origin + '/settings/tasks');
    await history.getByTestId('task-inbox').waitFor({ timeout: 6000 });
    await history
      .getByRole('button', { name: 'Succeeded', exact: true })
      .click();
    const rows = history.getByTestId('owner-task-row');
    await expect(rows).toHaveCount(2);
    await rows.first().click();
    await expect(history.locator('[role=dialog] img')).toBeVisible();
    await expect(history.locator('[role=dialog] a[download]')).toBeVisible();
    await history.close();
    return { user, storageState: await context.storageState() };
  } finally {
    db.close();
  }
}

async function verifyDesignPreview(browser, origin, output, child) {
  const url = origin + '/dev/design';
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error('Preview stopped early');
    if (await localPreview({ pid: child.pid, url: origin })) break;
    await delay(200);
  }
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  );
  try {
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    assert.equal(response?.status(), 200, 'Design preview');
    await expect(page.getByTestId('design-preview')).toBeVisible({
      timeout: 45000,
    });
    await expect(page.locator('meta[name=robots]')).toHaveAttribute(
      'content',
      /noindex/
    );
    for (const [width, layout] of [
      [1440, 'split'],
      [768, 'single'],
      [375, 'upload'],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('[data-preview-layout="' + layout + '"]').click();
      await expect(
        page.locator('[data-layout="' + layout + '"]')
      ).toBeVisible();
      for (const [state, selector] of [
        ['processing', '[role=status]'],
        ['success', '[role=status]'],
        ['error', '[role=alert]'],
        ['empty', '[data-testid=tool-status]'],
      ]) {
        await page.locator('[data-preview-state="' + state + '"]').click();
        await expect(
          page.locator('[data-slot=tool-results] ' + selector)
        ).toBeVisible();
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1
          ),
          'Preview overflow ' + layout
        );
      }
      await page.screenshot({
        path: join(output, 'preview-' + width + '.png'),
        fullPage: true,
      });
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyVisitors(browser, origin, dbPath, output, operator) {
  const { createClient } = await import('@libsql/client');
  const db = createClient({ url: 'file:' + dbPath });
  const { user, storageState } = operator;
  const admin = await browser.newContext({ storageState });
  try {
    await db.batch(
      [
        "insert into role(id,name,title,status) values('fixture','fixture','fixture','active')",
        "insert into permission(id,code,resource,action,title) values('all','*','*','*','fixture')",
        "insert into role_permission(id,role_id,permission_id) values('rp','fixture','all')",
        {
          sql: "insert into user_role(id,role_id,user_id) values('ur','fixture',?)",
          args: [user.id],
        },
      ],
      'write'
    );
    const endpoint = origin + '/api/admin/guest';
    const report = await (await admin.request.get(endpoint)).json();
    assert.equal(report.code, 0, report.message);
    assert(!report.data.cfg.submit && !report.data.cfg.purchase);
    const settings = await admin.request.post(endpoint, {
      headers: { origin },
      data: { ...report.data.cfg, submit: true, paused: false, budget: 500 },
    });
    const saved = await settings.json();
    assert.equal(saved.code, 0, saved.message);
    const campaignId = crypto.randomUUID();
    const campaign = await admin.request.put(endpoint, {
      headers: { origin },
      data: {
        id: campaignId,
        revision: 0,
        name: 'Guest trial',
        status: 'active',
        start: new Date(Date.now() - 60000).toISOString(),
        end: new Date(Date.now() + 600000).toISOString(),
        daily: false,
        n: 1,
        ip: 1,
        tools: ['ai'],
        models: [],
        specs: [],
        quantity: 1,
        dayCount: 10,
        dayBudget: 50,
        budget: 100,
        maxCost: 5,
        alert: 80,
      },
    });
    const created = await campaign.json();
    assert.equal(created.code, 0, created.message);
    const dashboard = await admin.newPage();
    for (const width of [390, 1440]) {
      await dashboard.setViewportSize({ width, height: 900 });
      await dashboard.goto(origin + '/admin/activities?kind=guest', {
        waitUntil: 'networkidle',
      });
      const row = dashboard.locator(
        `button[data-campaign="guest:${campaignId}"]`
      );
      await expect(row.locator('strong')).toHaveText('Guest trial');
      await row.click();
      await expect(
        dashboard.getByRole('progressbar', { name: /Today’s uses|今日次数/ })
      ).toBeVisible();
      await dashboard
        .getByRole('dialog')
        .getByRole('button', { name: /Participation|参与记录/ })
        .click();
      await expect(
        dashboard.getByRole('textbox', {
          name: /Search task ID, guest ID or email|搜索任务 ID、访客 ID 或邮箱/,
        })
      ).toBeVisible();
      await dashboard
        .getByRole('button', { name: /^Risk policies$|^风控策略$/ })
        .click();
      await expect(
        dashboard.getByRole('heading', { name: /^Risk policies$|^风控策略$/ })
      ).toBeVisible();
      await dashboard
        .getByRole('button', { name: /^Campaigns$|^活动管理$/ })
        .click();
      await dashboard.screenshot({
        path: join(output, 'guest-admin-' + width + '.png'),
        fullPage: true,
      });
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: width === 390 ? 'dark' : 'light',
        extraHTTPHeaders: {
          'x-real-ip': width === 390 ? '192.0.2.1' : '192.0.2.2',
        },
      });
      try {
        const page = await context.newPage();
        const base = origin + (width === 390 ? '/zh' : '');
        await page.goto(base + '/tools/ai', { waitUntil: 'networkidle' });
        await expect(page.getByTestId('guest-remaining')).toContainText('1');
        await page.getByTestId('tool-input').fill('Test landscape');
        await page.getByTestId('tool-submit').click();
        await expect(page.getByTestId('tool-result')).toBeVisible();
        await expect(page.getByTestId('guest-remaining')).toContainText('0');
        await page.screenshot({
          path: join(output, 'guest-tool-' + width + '.png'),
          fullPage: true,
        });
        await page.reload({ waitUntil: 'networkidle' });
        await expect(page.getByTestId('tool-submit')).toBeDisabled();
        await page.goto(base + '/settings/guest', { waitUntil: 'networkidle' });
        await expect(page.locator('article a').first()).toBeVisible();
        const nav = page.locator('main nav');
        await expect(nav.locator('a[aria-current="page"]')).toHaveAttribute(
          'href',
          new RegExp(base.slice(origin.length) + '/settings/guest$')
        );
        await expect(page.locator('main h2')).toHaveCount(3);
        await expect(page.locator('header').first()).toBeVisible();
        await expect(page.locator('footer')).toBeVisible();
        assert(
          await nav.evaluate((item) => {
            const header = document.querySelector('header');
            return (
              item.getBoundingClientRect().top >=
              header.getBoundingClientRect().bottom
            );
          })
        );
        const tasks = nav.locator('a[href$="/settings/tasks"]');
        await tasks.click();
        await expect(tasks).toHaveAttribute('aria-current', 'page');
        await page.goBack();
        await expect(page.locator('article a').first()).toBeVisible();
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1
          )
        );
        await page.screenshot({
          path: join(output, 'guest-history-' + width + '.png'),
          fullPage: true,
        });
        const file = await page.getByRole('heading').first().screenshot();
        const uploaded = await context.request.post(
          origin + '/api/storage/upload-image',
          {
            headers: { origin },
            multipart: {
              files: {
                name: 'example.png',
                mimeType: 'image/png',
                buffer: file,
              },
            },
          }
        );
        const response = await uploaded.json();
        assert.equal(response.code, 0, response.message);
        const target = origin + response.data.urls[0];
        assert(target.startsWith(origin + '/api/storage/guest-input?'));
        assert.deepEqual(
          await (await context.request.get(target)).body(),
          file
        );
        await context.clearCookies();
        assert.equal((await context.request.get(target)).status(), 404);
        await page.goto(base + '/tools/ai', { waitUntil: 'networkidle' });
        await expect(page.getByTestId('guest-remaining')).toContainText('0');
        await expect(page.getByTestId('tool-submit')).toBeDisabled();
      } finally {
        await context.close();
      }
    }
  } finally {
    db.close();
    await admin.close();
  }
}
