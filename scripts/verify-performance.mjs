import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

import { appEnv, choosePort } from './site-local-dev.mjs';

const port = await choosePort(0);
const origin = 'http://127.0.0.1:' + port;
mkdirSync('.verify', { recursive: true });
const directory = mkdtempSync(resolve('.verify/performance-'));
const database = 'file:' + directory + '/local.db';
let browser;
let server;
try {
  execFileSync(
    process.execPath,
    [
      'node_modules/drizzle-kit/bin.cjs',
      'push',
      '--dialect=sqlite',
      '--schema=./src/config/db/schema.sqlite.ts',
      '--url=' + database,
      '--force',
    ],
    { env: appEnv() }
  );
  server = spawn(process.execPath, ['.output/server/index.mjs'], {
    env: {
      ...appEnv(),
      HOST: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'production',
      VITE_APP_URL: origin,
      AUTH_URL: origin,
      AUTH_SECRET: randomBytes(32).toString('hex'),
      DATABASE_PROVIDER: 'sqlite',
      DATABASE_URL: database,
    },
    stdio: 'inherit',
  });
  browser = await chromium.launch();
  for (const path of ['/', '/zh']) {
    const page = await browser.newPage();
    const assets = new Set();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort()
    );
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (
        url.origin === origin &&
        url.pathname.startsWith('/assets/') &&
        url.pathname.endsWith('.js')
      ) {
        if (!response.ok()) errors.push(url.pathname);
        assets.add(url.pathname);
      }
    });
    const response = await page.goto(origin + path, {
      waitUntil: 'networkidle',
    });
    assert.equal(response.status(), 200);
    assert.equal(
      await page.locator('html').getAttribute('lang'),
      path === '/' ? 'en' : 'zh'
    );
    assert.deepEqual(errors, []);
    assert.ok(assets.size > 0);
    const scripts = [...assets].map((name) =>
      readFileSync('.output/public' + name)
    );
    const size = scripts.reduce((n, b) => n + b.length, 0);
    const gzip = scripts.reduce((n, b) => n + gzipSync(b).length, 0);
    console.log(path, { scripts: assets.size, size, gzip });
    const code = Buffer.concat(scripts).toString();
    assert.doesNotMatch(
      [...assets].join(' '),
      /rich-text-editor-client|dashboard-catalog/
    );
    // Route validators may contain message keys. Check actual unique copy.
    for (const locale of ['en', 'zh']) {
      const messages = JSON.parse(
        readFileSync('messages/' + locale + '.json', 'utf8')
      );
      for (const key of [
        'admin.logs.invalid_range',
        'admin.settings.apply_draft',
        'admin.logs.title',
      ]) {
        assert.ok(
          messages[key] && !code.includes(messages[key]),
          'Unexpected dashboard text: ' + locale + ' ' + key
        );
      }
    }
    assert.ok(size <= 1300000 && gzip <= 420000, 'Homepage JS exceeds budget');
    await page.close();
  }
} finally {
  await browser?.close();
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = new Promise((done) => server.once('exit', done));
    server.kill();
    await stopped;
  }
  rmSync(directory, { recursive: true, force: true });
}
