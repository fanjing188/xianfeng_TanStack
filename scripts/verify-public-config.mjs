import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export async function verifyPublicConfig(browser, origin) {
  for (const width of [375, 1440]) {
    for (const timing of ['early', 'late', 'failed']) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
      });
      try {
        const url = origin + '/sign-in';
        const html = await (await context.request.get(url)).text();
        assert.match(html, /type="email"/);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('console', (message) => {
          if (
            message.type() === 'error' &&
            /hydrat|react error #(418|423|425)/i.test(message.text())
          )
            errors.push(message.text());
        });
        let release;
        const blocked = new Promise((resolve) => {
          release = resolve;
        });
        await page.route('**/api/config/public', async (route) => {
          if (timing === 'late') await blocked;
          if (timing === 'failed')
            return route.fulfill({ status: 503, body: 'unavailable' });
          return route.fulfill({
            json: {
              code: 0,
              data: {
                email_auth_enabled: 'false',
                github_auth_enabled: 'true',
              },
            },
          });
        });
        const response = page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/config/public'
        );
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        if (timing === 'late') {
          await expect(page.locator('input[type=email]')).toBeVisible();
          release();
        }
        await response;
        if (timing === 'failed')
          await expect(page.locator('input[type=email]')).toBeVisible();
        else {
          await expect(
            page.getByRole('button', { name: /github/i })
          ).toBeVisible();
          await expect(page.locator('input[type=email]')).toHaveCount(0);
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  }
}
