import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { envConfigs } from '../src/config';
import { S3Provider } from '../src/core/storage';
import { publicImageType, siteStorage } from '../src/core/storage/site';
import {
  isStorageConfigured,
  storageProvider,
} from '../src/modules/storage/service';
import { putInput, readInput } from '../src/server/guest/inputs';

const owner = randomUUID();
const bytes = Uint8Array.of(255, 216, 255, 0);
const key = 'a'.repeat(32) + '.jpg';
const config = {
  storage_endpoint: 'https://storage.example.test',
  storage_access_key: 'example',
  storage_secret_key: 'test-only',
};
const publicCache = 'public, max-age=31536000, immutable';
const privateCache = 'private, no-store';

const env = { ...process.env };
const previous = { ...envConfigs };
test.beforeEach(() => {
  delete process.env.SITE_STORAGE_BUCKET;
  delete process.env.SITE_STORAGE_ROOT;
  Object.assign(envConfigs, config, {
    database_url: '',
    storage_public_domain: '',
    storage_bucket: '',
  });
});
test.afterEach(() => {
  for (const k of ['SITE_STORAGE_ROOT', 'SITE_STORAGE_BUCKET']) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  Object.assign(envConfigs, previous);
});

function enable() {
  process.env.SITE_STORAGE_BUCKET = 'images';
  process.env.SITE_STORAGE_ROOT = 'project-a';
}

test('partial scope, unsafe directory, public bucket domain and other projects fail closed', async () => {
  process.env.SITE_STORAGE_BUCKET = 'images';
  assert.throws(siteStorage);
  for (const root of ['', '../b', 'a/../b', 'a%2fb', 'a\\b']) {
    process.env.SITE_STORAGE_ROOT = root;
    assert.throws(siteStorage);
  }
  enable();
  assert.throws(() =>
    storageProvider({ ...config, r2_domain: 'https://cdn.example.test' })
  );
  const provider = storageProvider(config)!;
  assert.throws(() => provider.getPublicUrl({ key, bucket: 'other' }));
  await assert.rejects(provider.signReadUrl(key));
  for (const bad of [
    '../' + key,
    'project-b/public/' + key,
    'private/guest-inputs/' + key,
    '%2e%2e%2f' + key,
    'a'.repeat(32) + '.svg',
  ]) {
    assert.equal(publicImageType(bad), undefined);
    await assert.rejects(provider.readObject(bad), /invalid_object_key/);
  }
});

test('signed S3 and R2 uploads set immutable headers and only expose same-site project images', async (t) => {
  enable();
  const requests: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (req: Request) => {
    requests.push(req);
    return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } });
  });
  const provider = storageProvider(config)!;
  const uploaded = await provider.uploadFile({
    key,
    body: bytes,
    contentType: 'image/jpeg',
  });
  assert.equal(uploaded.url, '/api/storage/public-image?key=' + key);
  assert.equal(
    new URL(requests[0].url).pathname,
    '/images/project-a/public/' + key
  );
  assert.ok(requests[0].headers.has('Authorization'));
  assert.equal(requests[0].headers.get('Cache-Control'), publicCache);
  const { Route } = await import('../src/routes/api/storage/public-image');
  const { GET } = Route.options.server!.handlers as {
    GET(ctx: { request: Request }): Promise<Response>;
  };
  const get = (v: string) =>
    GET({
      request: new Request(
        'https://example.test/api/storage/public-image?key=' + v
      ),
    });
  for (const bad of [
    '%2e%2e%2f' + key,
    'other/public/' + key,
    key + '&key=' + key,
  ])
    assert.equal((await get(bad)).status, 404);
  assert.equal(requests.length, 1);
  const response = await get(key);
  assert.equal(response.headers.get('Cache-Control'), publicCache);
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(requests[1].url, requests[0].url);
  const s3 = new S3Provider({
    endpoint: config.storage_endpoint,
    region: 'us-east-1',
    bucket: 'legacy',
    accessKeyId: 'example',
    secretAccessKey: 'test-only',
  });
  assert.equal(
    (await s3.uploadFile({ key, body: bytes })).url,
    config.storage_endpoint + '/legacy/' + key
  );
  assert.equal(requests[2].headers.get('Cache-Control'), publicCache);
});

test('guest inputs are private, owner scoped, expire after 24 hours and reject anonymous reads', async (t) => {
  enable();
  let path = '';
  let modified = new Date().toUTCString();
  t.mock.method(globalThis, 'fetch', async (req: Request) => {
    if (req.method === 'PUT') {
      path = new URL(req.url).pathname;
      assert.equal(req.headers.get('Cache-Control'), privateCache);
    }
    return new Response(bytes, {
      status: new URL(req.url).pathname === path ? 200 : 404,
      headers: { 'Content-Type': 'image/jpeg', 'Last-Modified': modified },
    });
  });
  const input = await putInput(owner, 'jpg', bytes);
  assert.equal(
    path,
    '/images/project-a/private/guest-inputs/' + owner + '/' + input.key
  );
  assert.deepEqual((await readInput(owner, input.key)).body, bytes);
  await assert.rejects(readInput(randomUUID(), input.key));
  await assert.rejects(readInput(owner, '../' + input.key));
  const { Route } = await import('../src/routes/api/storage/guest-input');
  const { GET } = Route.options.server!.handlers as {
    GET(ctx: { request: Request }): Promise<Response>;
  };
  assert.equal(
    (await GET({ request: new Request('https://example.test' + input.url) }))
      .status,
    404
  );
  modified = new Date(Date.now() - 86401000).toUTCString();
  await assert.rejects(readInput(owner, input.key));
  modified = 'invalid';
  await assert.rejects(readInput(owner, input.key));
});

test('no configured bucket preserves local private disk fallback and expiry', async (t) => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'site-storage-'));
  t.after(async () => {
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  assert.equal(storageProvider({}), null);
  const input = await putInput(owner, 'jpg', bytes);
  assert.deepEqual((await readInput(owner, input.key)).body, bytes);
  await assert.rejects(readInput(randomUUID(), input.key));
  await utimes(
    join(dir, 'data/guest-inputs', owner, input.key),
    new Date(0),
    new Date(0)
  );
  await assert.rejects(readInput(owner, input.key), /expired_input/);
});

test('isStorageConfigured returns false instead of throwing on incomplete private project storage', async () => {
  process.env.SITE_STORAGE_BUCKET = 'images';
  process.env.SITE_STORAGE_ROOT = 'project-a';
  Object.assign(envConfigs, {
    storage_endpoint: '',
    storage_access_key: '',
    storage_secret_key: '',
    r2_access_key: '',
    r2_secret_key: '',
    r2_account_id: '',
    r2_endpoint: '',
  });
  assert.equal(await isStorageConfigured(), false);
});
