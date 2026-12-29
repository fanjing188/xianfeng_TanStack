import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@libsql/client';
import { chromium, expect } from '@playwright/test';

import { appEnv, choosePort } from './site-local-dev.mjs';
import { copyWorkingTree } from './working-copy.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'verify-ops-'));
const port = await choosePort(0),
  origin = 'http://127.0.0.1:' + port;
const env = {
  ...appEnv(),
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(cwd, 'fixture.db'),
  AUTH_SECRET: randomBytes(32).toString('hex'),
  CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_URL: origin,
  VITE_APP_URL: origin,
  HOST: '127.0.0.1',
  PORT: String(port),
  NODE_ENV: 'production',
  ENABLE_IN_PROCESS_SCHEDULER: 'false',
  GUEST_IP_HEADER: 'x-real-ip',
};
let server;
try {
  mkdirSync('.verify/ops', { recursive: true });
  copyWorkingTree(cwd);
  writeFileSync(
    join(cwd, 'src/product/site.json'),
    JSON.stringify({
      preset: 'legacy',
      examples: [],
      overrides: { siteOps: true },
    })
  );
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
  copyFileSync(
    join(cwd, 'src/config/db/schema.sqlite.ts'),
    join(cwd, 'src/config/db/schema.ts')
  );
  for (const args of [
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      '--schema=./src/config/db/schema.sqlite.ts',
      '--url=' + env.DATABASE_URL,
      '--force',
    ],
    ['node_modules/vite/bin/vite.js', 'build'],
  ])
    execFileSync(process.execPath, args, { cwd, env, stdio: 'inherit' });
  server = spawn(process.execPath, ['.output/server/index.mjs'], {
    cwd,
    env,
    stdio: 'inherit',
  });
  for (let n = 0; n < 100; n++) {
    if (server.exitCode !== null) throw Error('Preview failed');
    if (
      await fetch(origin + '/robots.txt')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await delay(100);
  }
  const db = createClient({ url: env.DATABASE_URL });
  await db.execute('pragma journal_mode=wal');
  await db.execute('pragma busy_timeout=3000');
  const browser = await chromium.launch();
  try {
    for (const width of [1440, 390]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        timezoneId: 'America/New_York',
        baseURL: origin,
      });
      const req = ctx.request;
      const p = await ctx.newPage();
      p.setDefaultTimeout(8000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => {
        if (r.url().includes('/api/admin/ops') && r.status() >= 400)
          errors.push(r.url() + ' ' + r.status());
      });
      await p.route('**/*', (r) =>
        r.request().url().startsWith(origin) ||
        r.request().url().startsWith('data:')
          ? r.continue()
          : r.abort()
      );
      const id = randomUUID(),
        headers = {
          origin,
          'x-forwarded-for': '192.0.2.' + (width === 390 ? 99 : 80),
        };
      const signup = await req.post('/api/auth/sign-up/email', {
        headers,
        data: {
          email: id + '@example.com',
          password: randomUUID(),
          name: 'Ops Tester',
        },
      });
      assert.ok(signup.ok(), String(signup.status()));
      const { user } = await signup.json();
      const codes = [
        'admin.access',
        'admin.ops.read',
        'admin.ops.onboarding.read',
        'admin.ops.onboarding.write',
        'admin.settings.read',
        'admin.ops.run',
      ];
      const path = '/api/admin/ops/onboarding';
      await db.batch(
        [
          {
            sql: "insert into role(id,name,title,status) values(?,?,?,'active')",
            args: [id, id, id],
          },
          {
            sql: 'insert into user_role(id,role_id,user_id) values(?,?,?)',
            args: [id, id, user.id],
          },
          {
            sql: 'update user set email_verified=1 where id=?',
            args: [user.id],
          },
          ...codes.flatMap((code) => [
            {
              sql: "insert or ignore into permission(id,code,resource,action,title) values(?,?,'ops','test','fixture')",
              args: [code, code],
            },
            {
              sql: 'insert into role_permission(id,role_id,permission_id) values(?,?,?)',
              args: [randomUUID(), id, code],
            },
          ]),
        ],
        'write'
      );
      await db.batch(
        ['published', 'draft'].map((status) => ({
          sql: 'insert into post(id,user_id,slug,type,title,status) values(?,?,?,?,?,?)',
          args: [
            randomUUID(),
            user.id,
            status + '-' + width,
            'article',
            status,
            status,
          ],
        })),
        'write'
      );
      await p.goto('/admin/ops');
      const step = (name) => p.locator('#step-' + name);
      try {
        await expect(step('brand')).toBeVisible();
        const act = async (name, action) => {
          const [response] = await Promise.all([
            p.waitForResponse(
              (r) =>
                r.url() === origin + path && r.request().method() === 'POST',
              { timeout: 8000 }
            ),
            step(name)
              .locator('[data-op=' + action + ']')
              .click(),
          ]);
          assert.equal(response.status(), 200, await response.text());
        };
        if (width === 390) await act('brand', 'restore');
        await step('deploy').locator('button').first().click();
        await expect(step('brand')).toBeFocused();
        await act('brand', 'done');
        await act('login', 'skip');
        await p.reload();
        await act('login', 'restore');
        await expect(step('login').locator('[data-op=skip]')).toBeVisible();
        await step('login').locator('a').click();
        await expect(p).toHaveURL(/settings.*launch=login/);
        await p.locator('a[href*="ops#step-login"]').click();
        await expect(step('login')).toBeFocused();
        const refreshed = p.waitForResponse(
          (r) => r.url().endsWith('/ops/read') && r.status() === 200,
          { timeout: 8000 }
        );
        const [inspection] = await Promise.all([
          p.waitForResponse((r) => r.url().endsWith('/ops/run'), {
            timeout: 8000,
          }),
          p.locator('#inspection button').first().click(),
        ]);
        assert.equal(inspection.status(), 200, await inspection.text());
        await refreshed;
        await p.waitForLoadState('networkidle');
        const map = await req.get('/sitemap.xml');
        assert.equal(map.status(), 200);
        assert.match(await map.text(), new RegExp('/blog/published-' + width));
        assert.doesNotMatch(await map.text(), /draft-/);
        assert.doesNotMatch(await map.text(), /\/admin|\/settings/);
        await db.execute({
          sql: "delete from role_permission where role_id=? and permission_id='admin.ops.onboarding.write'",
          args: [id],
        });
        const revision = (await (await req.get(path)).json()).data.revision;
        const deny = await req.post(path, {
          headers,
          data: { revision, step: 'login', action: 'done' },
        });
        assert.equal(deny.status(), 403);
        await p.reload();
        await expect(step('login')).toBeVisible();
        await expect(p.locator('[data-op]')).toHaveCount(0);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        );
        await p.screenshot({
          path: '.verify/ops/' + width + '.png',
          fullPage: true,
        });
        assert.deepEqual(errors, []);
        console.log(
          'PASS',
          width,
          'save, block, skip, restore, settings, inspect, revoke'
        );
      } catch (error) {
        console.log(p.url(), errors, await p.locator('body').innerText());
        throw error;
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    db.close();
  }
} finally {
  if (server && server.exitCode === null) {
    const closed = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await closed;
  }
  rmSync(cwd, { recursive: true, force: true });
}
