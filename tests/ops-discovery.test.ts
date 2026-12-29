import assert from 'node:assert/strict';
import { test } from 'node:test';

import { publicPage, renderSitemap } from '../src/lib/sitemap';
import { delta } from '../src/server/ops/run';
import { bingMap, googleMap, pushIndexNow } from '../src/server/ops/search';

const origin = 'https://fixture.example';
const pages = ['/', '/tools/a', '/blog/post'].map((path, i) => ({
  url: origin + path,
  version: String(i),
}));
test('sitemap parts contain public URLs only', () => {
  const xml = renderSitemap(pages, origin, 0, 2);
  assert.match(xml!, /sitemap.xml\?part=2/);
  assert.match(renderSitemap(pages, origin, 2, 2)!, /blog\/post/);
  assert.equal(renderSitemap(pages, origin, 3, 2), null);
  for (const path of [
    '/admin',
    '/zh/settings',
    '/api/test',
    '/a?draft=1',
    '/a%2Fb',
  ])
    assert.throws(() => publicPage(origin + path, origin));
  assert.deepEqual(delta(pages, { [origin + '/']: '0' }), pages.slice(1));
});
test('IndexNow verifies the key and submits only deduplicated URLs', async () => {
  const key = 'fixture-test';
  const calls: string[] = [];
  const receipt = await pushIndexNow(
    async (url, options) => {
      calls.push(String(url));
      if (!options?.body) return new Response(key);
      assert.deepEqual(JSON.parse(String(options.body)).urlList, [
        origin + '/',
      ]);
      return new Response('', { status: 202 });
    },
    origin,
    key,
    [origin + '/', origin + '/']
  );
  assert.equal(receipt.state, 'pending');
  assert.equal(calls.length, 2);
  const busy = await pushIndexNow(
    async () => new Response('', { status: 429 }),
    origin,
    key,
    [origin + '/']
  );
  assert.equal(busy.state, 'retry');
});
test('Google and Bing submissions use mock credentials and fixed destinations', async () => {
  const google = await googleMap(
    async (url, init) => {
      if (String(url).includes('oauth2.'))
        return Response.json({ access_token: 'test' });
      if (init?.method === 'PUT') {
        assert.ok(
          String(url).endsWith(encodeURIComponent(origin + '/sitemap.xml'))
        );
        return new Response(null, { status: 204 });
      }
      return Response.json({});
    },
    origin,
    {
      property: origin + '/',
      clientId: 'fixture',
      clientSecret: 'fixture',
      refreshToken: 'fixture',
    }
  );
  assert.equal(google.state, 'submitted');
  const bing = await bingMap(
    async (url, init) => {
      const method = new URL(String(url)).pathname.split('/').pop();
      if (method === 'SubmitFeed')
        assert.equal(
          JSON.parse(String(init?.body)).feedUrl,
          origin + '/sitemap.xml'
        );
      return Response.json({
        d: method === 'GetUserSites' ? [{ Url: origin, IsVerified: true }] : [],
      });
    },
    origin,
    'fixture'
  );
  assert.equal(bing.state, 'submitted');
});
