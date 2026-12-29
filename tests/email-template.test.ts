import assert from 'node:assert/strict';
import test from 'node:test';

import { createResendProvider } from '../src/core/email/resend';
import {
  renderVerifyEmailHtml,
  renderVerifyEmailText,
} from '../src/core/email/templates/verify-email';

test('verification email renders the branded card and two verification links', () => {
  const url = 'https://example.test/verify?token=example';
  const html = renderVerifyEmailHtml({
    appName: 'Example Site',
    logoUrl: 'http://example.test/logo.png',
    url,
  });

  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /linear-gradient\(/);
  assert.match(html, /Verify your email for Example Site/);
  assert.ok(html.includes('src="http://example.test/logo.png"'));
  assert.ok(html.includes('alt="Example Site"'));
  assert.equal(html.split(`href="${url}"`).length - 1, 2);
  assert.ok(html.includes(`>${url}</a>`));
  assert.match(html, /24 hours/);
  assert.match(html, /you can safely ignore it/);
});

test('verification email escapes all HTML special characters in text and attributes', () => {
  const input = `<>&"'`;
  const escaped = '&lt;&gt;&amp;&quot;&#39;';
  const html = renderVerifyEmailHtml({
    appName: input,
    logoUrl: `https://example.test/logo.png?name=${input}`,
    url: `https://example.test/verify?token=${input}`,
  });

  assert.ok(html.includes(`<strong>${escaped}</strong>`));
  assert.ok(html.includes(`alt="${escaped}"`));
  assert.ok(
    html.includes(`src="https://example.test/logo.png?name=${escaped}"`)
  );
  assert.ok(
    html.includes(`href="https://example.test/verify?token=${escaped}"`)
  );
  assert.ok(html.includes(`>https://example.test/verify?token=${escaped}</a>`));
  assert.ok(!html.includes(input));
});

test('verification email omits unsafe URLs from HTML and plain text', () => {
  for (const url of [
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,private',
    'file:///somewhere',
    '//example.test/verify',
    '/verify',
    'https://',
    'https://example.test/verify\n?token=bad',
  ]) {
    const html = renderVerifyEmailHtml({ url, logoUrl: url });
    const plainText = renderVerifyEmailText({ url });

    assert.doesNotMatch(html, /\b(?:href|src)=/i, url);
    assert.ok(!html.includes(url), url);
    assert.ok(!plainText.includes(url), url);
    assert.match(html, /verification link is unavailable/);
    assert.match(plainText, /verification link is unavailable/);
  }
});

test('plain text fallback preserves a valid URL and expiration instructions', () => {
  const url = 'https://example.test/verify?token=example&callbackURL=%2F';
  const plainText = renderVerifyEmailText({ appName: 'Example & Site', url });

  assert.ok(plainText.includes('Example & Site'));
  assert.ok(plainText.includes(`\n${url}\n`));
  assert.match(plainText, /24 hours/);
  assert.doesNotMatch(plainText, /<[^>]+>|&amp;/);
});

test('ResendProvider calls Resend REST API with native fetch and maps fields cleanly', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(JSON.stringify({ id: 're_test_123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const provider = createResendProvider({
      apiKey: 're_key_demo',
      defaultFrom: 'noreply@example.test',
    });
    const res = await provider.sendEmail({
      to: 'user@example.test',
      subject: 'Verify',
      html: '<p>Hi</p>',
      text: 'Hi',
      replyTo: 'support@example.test',
      tags: ['auth'],
      attachments: [
        {
          filename: 'hello.txt',
          content: Buffer.from('hello'),
          contentType: 'text/plain',
        },
      ],
    });
    assert.equal(res.success, true);
    assert.equal(res.messageId, 're_test_123');
    assert.equal(capturedUrl, 'https://api.resend.com/emails');
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer re_key_demo');
    const body = JSON.parse(String(capturedInit?.body));
    assert.equal(body.from, 'noreply@example.test');
    assert.deepEqual(body.to, ['user@example.test']);
    assert.equal(body.reply_to, 'support@example.test');
    assert.deepEqual(body.tags, [{ name: 'category', value: 'auth' }]);
    assert.equal(
      body.attachments[0].content,
      Buffer.from('hello').toString('base64')
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Resend rejects malformed success and does not expose upstream errors', async (t) => {
  const provider = createResendProvider({ apiKey: 'demo' });
  for (const status of [200, 422]) {
    const mock = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ message: 'private recipient address' }, { status })
    );
    const result = await provider.sendEmail({
      to: 'user@example.test',
      subject: 'Verify',
      text: 'Hi',
    });
    assert.equal(result.success, false);
    assert.equal(result.error, `Resend API error (${status})`);
    mock.mock.restore();
  }
});
