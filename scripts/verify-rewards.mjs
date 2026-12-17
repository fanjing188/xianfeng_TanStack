import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@libsql/client';
import { chromium, expect } from '@playwright/test';

import { appEnv, choosePort } from './site-local-dev.mjs';
import { copyWorkingTree } from './working-copy.mjs';

const studio = existsSync('src/components/studio-rewards.tsx');
const cwd = mkdtempSync(join(tmpdir(), 'verify-rewards-'));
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
};
let server;
try {
  mkdirSync('.verify/rewards', { recursive: true });
  copyWorkingTree(cwd);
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
  const browser = await chromium.launch();
  try {
    for (const width of [1440, 390]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        baseURL: origin,
      });
      const req = ctx.request;
      const p = await ctx.newPage();
      p.setDefaultTimeout(8000);
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => {
        if (r.url().includes('/api/rewards')) console.log(r.url(), r.status());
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
          name: 'Rewards Tester',
        },
      });
      assert.ok(signup.ok(), String(signup.status()));
      const { user } = await signup.json();
      const get = async (url) => {
        const res = await req.get(url);
        const obj = await res.json();
        assert.equal(obj.code, 0, obj.message);
        return obj.data;
      };
      const post = async (url, data) => {
        const res = await req.post(url, { headers, data });
        const obj = await res.json();
        assert.equal(obj.code, 0, obj.message);
        return obj.data;
      };
      assert.equal((await req.get('/api/admin/rewards')).status(), 403);
      assert.equal((await get('/api/rewards')).identity, 'verify');
      await db.batch(
        [
          "insert or ignore into role(id,name,title,status) values('fixture','fixture','fixture','active')",
          "insert or ignore into permission(id,code,resource,action,title) values('all','*','*','*','fixture')",
          "insert or ignore into role_permission(id,role_id,permission_id) values('rp','fixture','all')",
          {
            sql: "insert into user_role(id,role_id,user_id) values(?,'fixture',?)",
            args: [id, user.id],
          },
          {
            sql: 'update user set email_verified=1 where id=?',
            args: [user.id],
          },
        ],
        'write'
      );
      const base = '/api/admin/rewards';
      const title = 'Daily ' + id.slice(0, 6);
      await p.goto('/admin/rewards');

      await p.getByRole('button', { name: /New campaign|新建活动/ }).click();
      await p.locator('[name=en]').fill(title);
      await p.locator('[name=zh]').fill(title);
      await p.getByRole('button', { name: /^Save$|^保存$/ }).click();
      const row = p.locator('article').filter({ hasText: title });
      await row.getByRole('button', { name: /Activate|启用/ }).click();
      await expect(
        row.getByRole('button', { name: /Pause|暂停/ })
      ).toBeVisible();
      const testLayout = async (name) => {
        await p.screenshot({
          animations: 'disabled',
          path: '.verify/rewards/' + name + '-' + width + '.png',
        });
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1
          ),
          name + ' overflow'
        );
      };
      await testLayout('admin');
      const report = await get(base),
        r = report.campaigns.find((c) => c.en === title);
      assert.equal(r.status, 'active');
      const config = {
        kind: 'once',
        en: 'Welcome ' + id.slice(0, 6),
        zh: 'Welcome ' + id.slice(0, 6),
        descriptionEn: '',
        descriptionZh: '',
        image: '',
        start: new Date(Date.now() - 60000).toISOString(),
        end: new Date(Date.now() + 86400000 * 5).toISOString(),
        offset: 480,
        amount: 2,
        dailyCap: 100,
        totalCap: 100,
        sort: 3,
        expiry: 'days',
        days: 2,
        until: '',
      };
      const once = await post(base, { config });
      await post(base + '/publish', { id: once.id, revision: 1 });
      const before = (await get('/api/credits')).balance;
      await p.goto(studio ? '/' : '/settings/rewards');

      if (studio) {
        await p.locator('#studio-prompt').fill('Keep this test draft');
        await p.getByTestId('rewards-open').click();
        await expect(p.getByRole('dialog')).toBeVisible();
      }
      await expect(
        p.locator('article').filter({ hasText: title })
      ).toBeVisible();
      await testLayout('rewards');
      for (const item of [title, config.en]) {
        const card = p.locator('article').filter({ hasText: item });
        await card.getByTestId('reward-claim').click();
        await expect(card.getByRole('status')).toHaveText(/Claimed|已领取/, {
          timeout: 7000,
        });
      }
      if (studio) {
        await p.keyboard.press('Escape');
        await expect(p.locator('#studio-prompt')).toHaveValue(
          'Keep this test draft'
        );
        await expect(p.getByTestId('rewards-open').locator('span')).toHaveCount(
          0
        );
      }
      await p.goto('/settings/rewards');
      await expect(
        p.getByText(/Reward history|领取记录/).first()
      ).toBeVisible();
      await testLayout('claimed');
      assert.equal((await get('/api/credits')).balance, before + 3);
      assert.equal((await get('/api/rewards/history')).length, 2);
      await p.goto('/settings/credits');
      await expect(p.getByText(title, { exact: false }).first()).toBeVisible();
      await post(base + '/pause', { id: r.id, revision: r.revision });
      await post(base + '/end', { id: once.id, revision: 2 });
      assert.equal((await get('/api/credits')).balance, before + 3);
      assert.deepEqual(errors, []);
      console.log(
        'PASS',
        port,
        width,
        'admin, daily, once, balance, history, pause, end'
      );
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
