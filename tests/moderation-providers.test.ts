import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';

import type { ModerationImage } from '../src/core/moderation';
import { createModerationProvider } from '../src/core/moderation/providers';
import { testModerationSettings } from '../src/server/ai-tasks/moderation-settings';

function pngHeader(width = 280, height = 280): ModerationImage {
  const bytes = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return { mimeType: 'image/png', bytes };
}

const context = {
  phase: 'output' as const,
  requestKey: 'task-123',
  signal: new AbortController().signal,
};

test('connection test checks both modalities even while moderation is off', async (t) => {
  const inputs: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/moderations');
    assert.equal(
      new Headers(init.headers).get('Authorization'),
      'Bearer sample-key'
    );
    const { input } = JSON.parse(String(init.body));
    inputs.push(typeof input === 'string' ? 'text' : 'image');
    return Response.json({ results: [{ flagged: false }] });
  });

  const result = await testModerationSettings({
    moderation_enabled: 'false',
    moderation_provider: 'openai',
    moderation_openai_api_key: 'sample-key',
  });
  assert.equal(result.success, true);
  assert.deepEqual(result.details, {
    openai_text: 'Passed',
    openai_image: 'Passed',
  });
  assert.deepEqual(inputs.sort(), ['image', 'text']);
});

test('connection test rejects incomplete Waffo configuration before requests', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    assert.fail('unexpected vendor request')
  );
  const result = await testModerationSettings({
    moderation_provider: 'waffo',
    moderation_waffo_merchant_id: 'merchant',
    moderation_waffo_private_key: 'sample-key',
  });
  assert.equal(result.success, false);
  assert.match(result.message, /images and generated outputs/);
});

for (const [id, host] of [
  ['openai', 'api.openai.com'],
  ['apimart', 'api.apimart.ai'],
] as const) {
  test(`${id} checks each mixed-content item independently and fails closed`, async (t) => {
    const calls: unknown[] = [];
    t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
      assert.equal(url, `https://${host}/v1/moderations`);
      assert.equal(
        new Headers(init.headers).get('Authorization'),
        'Bearer test-key'
      );
      assert.equal(init.redirect, 'error');
      assert.equal(init.signal, context.signal);
      const body = JSON.parse(String(init.body));
      assert.equal(body.model, 'omni-moderation-latest');
      assert.equal(body.stream, id === 'apimart' ? false : undefined);
      calls.push(body.input);
      return Response.json({
        results:
          body.input === 'broken'
            ? []
            : [{ flagged: typeof body.input !== 'string' }],
      });
    });
    const image = pngHeader();
    const provider = createModerationProvider(id, { apiKey: 'test-key' });

    assert.deepEqual(
      await provider.review(
        { texts: ['ordinary', 'broken'], images: [image] },
        context
      ),
      ['allow', 'unavailable', 'block']
    );
    assert.deepEqual(calls, [
      'ordinary',
      'broken',
      [
        {
          type: 'image_url',
          image_url: {
            url: `data:image/png;base64,${Buffer.from(image.bytes).toString('base64')}`,
          },
        },
      ],
    ]);
  });
}

test('SeeAPI polls accepted jobs and reuses keys only for identical submissions', async (t) => {
  const submitted: { key: string | null; body: any }[] = [];
  const polls: string[] = [];
  const host = 'https://api.seeapi.com/v1/inferences';
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    assert.equal(
      new Headers(init.headers).get('Authorization'),
      'Bearer test-key'
    );
    if (url === host) {
      const body = JSON.parse(String(init.body));
      submitted.push({
        key: new Headers(init.headers).get('Idempotency-Key'),
        body,
      });
      if (body.model === 'text-nsfw-filter') {
        return Response.json({
          id: 'task_text',
          status: 'succeeded',
          result: { type: 'json', data: { flagged: false } },
        });
      }
      assert.equal(body.endpoint, 'image-moderation');
      assert.equal(body.input.strict_special_care, true);
      return Response.json(
        { id: 'task_image', status: 'processing', result: null },
        { status: 202 }
      );
    }
    polls.push(url);
    return Response.json({
      id: 'task_image',
      status: 'succeeded',
      result: { type: 'json', data: { flagged: true } },
    });
  });
  const provider = createModerationProvider('seeapi', { apiKey: 'test-key' });
  const content = { texts: ['ordinary'], images: [pngHeader()] };
  const verdicts = [
    { decision: 'allow', requestId: 'task_text' },
    { decision: 'block', requestId: 'task_image' },
  ];

  assert.deepEqual(await provider.review(content, context), verdicts);
  assert.deepEqual(await provider.review(content, context), verdicts);
  assert.deepEqual(
    await provider.review({ ...content, images: [pngHeader(281)] }, context),
    verdicts
  );
  assert.deepEqual(polls, Array(3).fill(`${host}/task_image`));
  assert.deepEqual(submitted.slice(0, 2), submitted.slice(2, 4));
  assert.equal(submitted[0].key, submitted[4].key);
  assert.notEqual(submitted[1].key, submitted[5].key);
  assert.notEqual(submitted[0].key, submitted[1].key);

  assert.deepEqual(
    await provider.review(
      {
        texts: [],
        images: [
          pngHeader(279),
          { mimeType: 'image/webp', bytes: new Uint8Array([1]) },
        ],
      },
      context
    ),
    Array(2).fill({ decision: 'unavailable', unsupported: true })
  );
  assert.equal(submitted.length, 6);
});

test('SeeAPI fails closed on a missing verdict', async (t) => {
  t.mock.method(globalThis, 'fetch', () =>
    Response.json({
      id: 'task_text',
      status: 'succeeded',
      result: null,
    })
  );
  const provider = createModerationProvider('seeapi', { apiKey: 'test-key' });
  assert.deepEqual(
    await provider.review({ texts: ['ordinary'], images: [] }, context),
    ['unavailable']
  );
});

test('Waffo signs prompt requests and includes the moderation request ID', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const path = '/v1/actions/verification/scan-prompt';
  const prompts = ['allow', 'review', 'block', 'unknown'];
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    (url: string, init: RequestInit) => {
      assert.equal(url, `https://api.waffo.ai${path}`);
      const headers = new Headers(init.headers);
      assert.equal(headers.get('X-Merchant-Id'), 'MER_123');
      assert.equal(init.redirect, 'manual');
      const body = String(init.body);
      const hash = createHash('sha256').update(body).digest('base64');
      assert.ok(
        verify(
          'sha256',
          Buffer.from(`POST\n${path}\n${headers.get('X-Timestamp')}\n${hash}`),
          publicKey,
          Buffer.from(headers.get('X-Signature')!, 'base64')
        )
      );
      const { prompt, semantic } = JSON.parse(body);
      assert.equal(semantic, 'enforce');
      return Response.json({
        data: { action: prompt, requestId: `req_${prompt}` },
      });
    }
  );
  const provider = createModerationProvider('waffo', {
    merchantId: 'MER_123',
    privateKey: privateKey
      .export({ type: 'pkcs8', format: 'der' })
      .toString('base64'),
  });
  const unsupported = { decision: 'unavailable', unsupported: true };
  assert.deepEqual(
    await provider.review(
      { texts: prompts, images: [pngHeader()] },
      { ...context, phase: 'input' }
    ),
    [
      { decision: 'allow', requestId: 'req_allow' },
      { decision: 'unavailable', requestId: 'req_review', pending: true },
      { decision: 'block', requestId: 'req_block' },
      'unavailable',
      unsupported,
    ]
  );
  assert.deepEqual(
    await provider.review({ texts: ['generated text'], images: [] }, context),
    [unsupported]
  );
  assert.equal(fetch.mock.callCount(), 4);
});

// One transparent VP8L pixel encoded by libwebp.
const staticWebp = Buffer.from(
  '524946461e000000574542505650384c110000002f0000001007d0ba46b4ba808188e87f0000',
  'hex'
);

function inspectReviewPng(bytes: Buffer) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16), 280);
  assert.equal(bytes.readUInt32BE(20), 280);
  assert.equal(bytes[25], 6); // RGBA
  const chunks: Buffer[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const name = bytes.toString('ascii', offset + 4, offset + 8);
    assert.ok(['IHDR', 'IDAT', 'IEND'].includes(name));
    if (name === 'IDAT')
      chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  assert.equal(offset, bytes.length);
  const rows = inflateSync(Buffer.concat(chunks));
  assert.equal(rows.length, 280 * (1 + 280 * 4));
  assert.equal(rows[0], 1); // Sub filter
  assert.deepEqual([...rows.subarray(1, 5)], [17, 117, 213, 128]);
}

test('SeeAPI receives lossless PNG when reviewing static WebP input and output', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.seeapi.com/v1/inferences');
    assert.equal(init.redirect, 'manual');
    const { endpoint, input } = JSON.parse(String(init.body));
    assert.equal(endpoint, 'image-moderation');
    assert.equal(input.strict_special_care, true);
    const [mime, encoded] = input.image_url.split(',');
    assert.equal(mime, 'data:image/png;base64');
    inspectReviewPng(Buffer.from(encoded, 'base64'));
    calls++;
    return Response.json({
      id: 'task_static_webp',
      status: 'succeeded',
      result: { type: 'json', data: { flagged: calls === 2 } },
    });
  });
  const provider = createModerationProvider('seeapi', { apiKey: 'test-key' });
  const images = [{ mimeType: 'image/webp', bytes: staticWebp }] as const;
  assert.deepEqual(
    await provider.review(
      { texts: [], images },
      { ...context, phase: 'input' }
    ),
    [{ decision: 'allow', requestId: 'task_static_webp' }]
  );
  assert.deepEqual(await provider.review({ texts: [], images }, context), [
    { decision: 'block', requestId: 'task_static_webp' },
  ]);
  assert.equal(calls, 2);
});

test('SeeAPI never submits malformed, animated, or oversized WebP', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    assert.fail('unsupported WebP must not be submitted')
  );
  const animated = Buffer.from(
    '524946468800000057454250565038580a00000012000000000000000000414e494d06000000ffffffff0000414e4d462a000000000000000000000000000000640000005650384c110000002f0000001007d0ba46b4ba808188e87f0000414e4d462a000000000000000000000000000000640000005650384c110000002f0000001007d0ba46b4ba808188e87f0000',
    'hex'
  );
  const large = Buffer.from(staticWebp);
  // VP8L frame width encoded as width - 1 in the first 14 bits.
  large.writeUInt16LE(0x3fff, 21);
  const provider = createModerationProvider('seeapi', { apiKey: 'test-key' });
  for (const bytes of [staticWebp.subarray(0, 13), animated, large]) {
    assert.deepEqual(
      await provider.review(
        { texts: [], images: [{ mimeType: 'image/webp', bytes }] },
        context
      ),
      [{ decision: 'unavailable', unsupported: true }]
    );
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('SeeAPI rejects redirect responses without forwarding credentials', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(url, 'https://api.seeapi.com/v1/inferences');
      assert.equal(init.redirect, 'manual');
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://other.example.com/' },
      });
    }
  );
  const provider = createModerationProvider('seeapi', { apiKey: 'test-key' });
  assert.deepEqual(
    await provider.review({ texts: ['fixture'], images: [] }, context),
    ['unavailable']
  );
  assert.equal(fetch.mock.callCount(), 1);
});
