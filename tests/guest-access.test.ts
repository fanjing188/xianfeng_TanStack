import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eq } from 'drizzle-orm';

const dir = await mkdtemp(join(tmpdir(), 'guest-trials-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'tasks.db'),
  NODE_ENV: 'test',
  AUTH_SECRET: 'isolated-guest-test-not-a-credential',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    '--url=' + process.env.DATABASE_URL,
    '--force',
  ],
  { stdio: 'pipe' }
);
const { db } = await import('../src/core/db');
const schema = await import('../src/config/db/schema');
const { atomic } = await import('../src/core/db/atomic');
const { reserve, row, settlement } = await import('../src/core/guest-ledger');
const { policy, network, digest } = await import('../src/server/guest/shared');
const { initialize, visitor, verify, businessSession, logout } =
  await import('../src/server/guest/identity');
const { quote, admit, dayKey, rejectReservation } =
  await import('../src/server/guest/activity');
const { defaults, guestCenterAvailable } =
  await import('../src/lib/guest-policy');
const { submitModeratedTask, SubmissionUnknownError } =
  await import('../src/server/ai-tasks/moderation');
const { findTask, finishModeratedTask } =
  await import('../src/modules/ai-tasks/service');
const { executeAdmin, findOperation } =
  await import('../src/server/admin/execute');
const { toolTaskEntry } = await import('../src/server/task-entry');
const { readTaskEntry } = await import('../src/lib/task-entry');
const {
  riskRule,
  promotionBudget,
  promotionUsage,
  guestVerification,
  promotionCampaign,
  promotionReservation,
} = schema;
after(async () => {
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});
const req = (cookie = '', ip = '192.0.2.3') =>
  new Request('http://localhost:3000/api/guest', {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost:3000', 'x-real-ip': ip },
  });
const cfg = { ...defaults, submit: true, paused: false, budget: 100 };
const offer = {
  tool: 'ai',
  model: 'fixture',
  spec: 'small',
  quantity: 1,
  maxCost: 10,
  reviewCost: 2,
};
const campaign = {
  name: 'trial',
  start: '2000-01-01T00:00:00.000Z',
  end: '2099-01-01T00:00:00.000Z',
  status: 'active',
  daily: false,
  n: 1,
  ip: 1,
  tools: ['ai'],
  models: ['fixture'],
  specs: ['small'],
  quantity: 1,
  dayCount: 100,
  budget: 100,
  dayBudget: 50,
  maxCost: 10,
  alert: 80,
};
async function configure(next: typeof cfg) {
  await db()
    .update(riskRule)
    .set({
      data: JSON.stringify(next),
      revision: (await policy()).revision + 1,
    })
    .where(eq(riskRule.id, 'site'));
}
async function attempt(ip: string) {
  const cookie = (await initialize(req('', ip))).split(';')[0];
  const request = req(cookie, ip);
  const v = await visitor(request);
  assert(v);
  return { visitor: v, request, offer, paid: false };
}
test('default deny, trusted proxy only, IPv6 /64 and site timezone', async () => {
  assert.equal((await policy()).submit, false);
  await assert.rejects(initialize(req()));
  delete process.env.GUEST_IP_HEADER;
  assert.equal(network(req()), '');
  process.env.GUEST_IP_HEADER = 'x-real-ip';
  assert.equal(
    network(req('', '2001:db8::1')),
    network(req('', '2001:db8::2'))
  );
  assert.notEqual(
    network(req('', '2001:db8::1')),
    network(req('', '2001:db8:1::1'))
  );
  assert.equal(
    dayKey('Asia/Shanghai', new Date('2026-01-01T16:00:00Z')),
    '2026-01-02'
  );
  await db()
    .insert(riskRule)
    .values({ id: 'site', revision: 1, data: JSON.stringify(cfg) });
  await db()
    .insert(promotionCampaign)
    .values({ id: 'trial', revision: 1, data: JSON.stringify(campaign) });
});

test('guest API renews near-expiry sessions and agrees on recovery availability', async () => {
  const { Route } = await import('../src/routes/api/guest');
  const { GET, POST } = (Route.options as any).server.handlers;
  const get = (cookie?: string) =>
    GET({
      request: new Request('http://localhost:3000/api/guest', {
        headers: cookie ? { cookie } : undefined,
      }),
    }) as Promise<Response>;

  const guest = await attempt('192.0.2.211');
  const cookie = guest.request.headers.get('cookie')!;
  const current = await get(cookie);
  assert.equal(current.headers.get('set-cookie'), null);
  const shortExpiry = new Date(Date.now() + 60_000).toISOString();
  await db()
    .update(schema.guestSession)
    .set({ expires: shortExpiry })
    .where(eq(schema.guestSession.id, guest.visitor.id));
  const renewed = await get(cookie);
  assert.match(renewed.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax/);
  assert.equal(renewed.headers.get('cache-control'), 'private, no-store');
  assert.ok((await visitor(guest.request))!.expires > shortExpiry);

  await configure({ ...cfg, submit: false, purchase: false });
  try {
    const disabled = await (await get()).json();
    assert.equal(disabled.data.recoverable, false);
    assert.equal(guestCenterAvailable(disabled.data), false);
    assert.equal(
      guestCenterAvailable((await (await get(cookie)).json()).data),
      true
    );
    await configure({ ...cfg, submit: true, purchase: false });
    const submitOnly = await (await get()).json();
    assert.equal(submitOnly.data.submit, true);
    assert.equal(submitOnly.data.active, false);
    assert.equal(submitOnly.data.recoverable, false);
    assert.equal(guestCenterAvailable(submitOnly.data), false);

    const email = 'recovery-policy@example.com';
    const code = '381627';
    const id = digest(JSON.stringify(['recover', email, '']));
    await db().insert(schema.guestIdentity).values({
      id: guest.visitor.owner,
      email,
      created: new Date().toISOString(),
    });
    await db()
      .insert(guestVerification)
      .values({
        id,
        digest: digest(id + code),
        expires: new Date(Date.now() + 60000).toISOString(),
        attempts: 0,
      });
    const post = (ip: string) => {
      const request = req('', ip);
      const headers = new Headers(request.headers);
      headers.set('Content-Type', 'application/json');
      return POST({
        request: new Request(request, {
          headers,
          body: JSON.stringify({
            action: 'email',
            purpose: 'recover',
            email,
            code,
          }),
        }),
      }) as Promise<Response>;
    };
    assert.equal((await post('192.0.2.212')).status, 400);

    await configure({ ...cfg, submit: false, purchase: true });
    const purchaseOnly = await (await get()).json();
    assert.equal(purchaseOnly.data.active, false);
    assert.equal(purchaseOnly.data.recoverable, true);
    assert.equal(guestCenterAvailable(purchaseOnly.data), true);
    const purchaseRecovery = await post('192.0.2.213');
    assert.equal(purchaseRecovery.status, 200);
    assert.equal(
      (await purchaseRecovery.json()).data.choices[0].id,
      guest.visitor.owner
    );

    await configure({ ...cfg, submit: false, purchase: false });
    await db()
      .insert(riskRule)
      .values({ id: 'recovery', revision: 1, data: 'true' });
    const recovery = await (await get()).json();
    assert.equal(recovery.data.recoverable, true);
    assert.equal(guestCenterAvailable(recovery.data), true);
    const storedRecovery = await post('192.0.2.214');
    assert.equal(storedRecovery.status, 200);
    assert.equal(
      (await storedRecovery.json()).data.choices[0].id,
      guest.visitor.owner
    );
  } finally {
    await db().delete(riskRule).where(eq(riskRule.id, 'recovery'));
    await configure(cfg);
  }
});

test('20 requests race for one final use or one remaining budget unit', async () => {
  for (const [key, max, cap] of [
    ['count', 1, 1000],
    ['budget', 30, 10],
  ] as const) {
    const ids = Array.from({ length: 20 }, () => crypto.randomUUID());
    const limits = {
      counters: [[key, max]] as [string, number][],
      budgets: [[key, cap]] as [string, number][],
      slot: 'x',
      review: 0,
    };
    const outcomes = await Promise.allSettled(
      ids.map((id) => reserve(id, 'u', 'test', 10, limits))
    );
    assert.equal(outcomes.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal((await row(promotionUsage, key)).used, 1);
    assert.equal((await row(promotionBudget, key)).held, 10);
    const id = ids[outcomes.findIndex((x) => x.status === 'fulfilled')];
    const steps = await settlement(id, false, 3);
    await Promise.allSettled([atomic(steps), atomic(steps)]);
    assert.equal((await row(promotionBudget, key)).spent, 3);
    assert.equal((await row(promotionBudget, key)).held, 0);
    assert.equal((await row(promotionUsage, key)).used, 0);
  }
});
test('IP and device quotas survive clearing cookies and moving networks; paid path remains independent', async () => {
  const a = await attempt('192.0.2.5');
  await admit('one', a);
  await atomic(await settlement('one', true, 6));
  assert.equal((await row(promotionBudget, 'site')).spent, 6);
  await assert.rejects(quote({ ...a, request: req('', '192.0.2.6') }));
  await assert.rejects(quote(await attempt('192.0.2.5')));
  await configure({ ...cfg, paused: true });
  await assert.rejects(quote(await attempt('192.0.2.8')));
  await admit('paid', { ...a, paid: true });
  await rejectReservation('paid', 0);
  await configure({ ...cfg, challenge: 'always' });
  await assert.rejects(
    admit('bot', await attempt('192.0.2.8')),
    /challenge_required/
  );
  await configure(cfg);
});
test('async unknown retains hold, terminal failure restores trial once, owner-only retrieval', async () => {
  const guest = await attempt('192.0.2.9');
  const landing = '/events/guest-week';
  guest.request.headers.set(
    'referer',
    'http://localhost:3000' + landing + '?token=discarded#personal'
  );
  const result = await submitModeratedTask(
    {
      storage: {
        async putPrivate() {},
        async getReadUrl() {
          return '';
        },
      },
      moderation: {
        async review(c) {
          return c.texts.map(() => 'allow' as const);
        },
      },
    },
    {
      guest,
      entry: toolTaskEntry(guest.request, guest.offer.tool, [landing]),
      userId: guest.visitor.owner,
      model: 'fixture',
      provider: 'mock',
      prompt: 'example',
      mediaType: 'text',
      costCredits: 10,
      generate: async () => {
        throw new SubmissionUnknownError();
      },
    }
  );
  assert.equal(result.code, 'accepted');
  if (result.code !== 'accepted') return;
  const task = await findTask(result.taskId, guest.visitor.owner);
  assert(task);
  assert.equal(task.costCredits, 0);
  assert.equal(await findTask(result.taskId, 'other'), undefined);
  assert.equal((await row(promotionReservation, task.id)).state, 'held');
  const parameters = (await row(schema.taskRun, task.id)).parameters;
  const publicEntry = { tool: 'ai', page: landing, guest: 'trial' };
  assert.deepEqual(readTaskEntry(parameters), publicEntry);
  assert.doesNotMatch(
    parameters,
    /discarded|personal|ip:|device:|budget|siteKey/
  );
  const selected = { id: 'trial', name: campaign.name };
  assert.deepEqual(readTaskEntry(parameters, true), {
    ...publicEntry,
    campaign: selected,
  });
  for (const canSeeCampaign of [false, true, false]) {
    const actor = {
      userId: guest.visitor.owner,
      permissions: [
        'admin.tasks.read',
        ...(canSeeCampaign ? ['admin.guest.read'] : []),
      ],
    };
    for (const list of [true, false]) {
      const response = await executeAdmin(
        findOperation(list ? 'tasks_list' : 'tasks_get'),
        list ? { search: task.id } : { id: task.id },
        actor
      );
      assert.equal(response.status, 200);
      const { data } = await response.json();
      const result = list ? data.items[0] : data;
      assert.deepEqual(
        result.entry,
        canSeeCampaign ? { ...publicEntry, campaign: selected } : publicEntry
      );
      if (!canSeeCampaign)
        assert.doesNotMatch(JSON.stringify(result), /"campaign"/);
      assert.doesNotMatch(
        JSON.stringify(result),
        /discarded|personal|counters|siteKey|device:|ip:/
      );
    }
  }
  await finishModeratedTask(task, { failure: 'generation_failed' });
  await finishModeratedTask(task, { failure: 'generation_failed' });
  assert.equal((await quote(guest)).remaining, 1);
  assert.equal((await row(promotionBudget, 'site')).held, 0);
});
test('verified checkout and recovery use a one-time, purpose-specific code, old assets survive disabling', async () => {
  const g = await attempt('192.0.2.12');
  await configure({ ...cfg, purchase: true });
  assert.equal(await businessSession(g.request, 'purchase'), null);
  const email = 'test@example.com';
  const code = '326817';
  async function issue(purpose: 'bind' | 'recover') {
    const id = digest(
      JSON.stringify([purpose, email, purpose === 'bind' ? g.visitor.id : ''])
    );
    await db()
      .insert(guestVerification)
      .values({
        id,
        digest: digest(id + code),
        expires: new Date(Date.now() + 60000).toISOString(),
        attempts: 0,
      });
    return { purpose, email, code };
  }
  const binding = await issue('bind');
  await assert.rejects(verify(req(), binding));
  const out = await verify(g.request, binding);
  const first = req(out.cookie!.split(';')[0]);
  assert.equal((await businessSession(first, 'purchase'))?.user.email, email);
  assert.equal(await visitor(g.request), null);
  await configure({ ...cfg, submit: false });
  assert.equal(await businessSession(first, 'purchase'), null);
  assert.equal(await businessSession(first, 'submit'), null);
  const data = await issue('recover');
  await assert.rejects(verify(req(), { ...data, code: '000000' }));
  const choices = await verify(req(), data);
  assert.equal(choices.choices![0].id, g.visitor.owner);
  const recovered = await verify(req(), { ...data, owner: g.visitor.owner });
  await assert.rejects(verify(req(), { ...data, owner: g.visitor.owner }));
  const other = req(recovered.cookie!.split(';')[0]);
  assert.equal(
    (await businessSession(other, 'read'))?.user.id,
    g.visitor.owner
  );
  await logout((await visitor(other))!, true);
  assert.equal(await visitor(first), null);
});

test('mock email and payment, same verified owner after replay, provider email does not take ownership', async (t) => {
  const { ResendProvider } = await import('../src/core/email/resend');
  const { PaymentManager } = await import('../src/core/payment');
  const { saveConfigs } = await import('../src/modules/config/service');
  const { getBalance } = await import('../src/modules/credits/service');
  const { settleCheckoutOrder } =
    await import('../src/modules/payment/service');
  const { Route } = await import('../src/routes/api/payment/checkout');
  const { listPricingProducts } = await import('../src/config/pricing');
  await configure({ ...cfg, purchase: true });
  await saveConfigs({
    guest_post_enabled: 'true',
    guest_post_min_words: '10',
    resend_api_key: 'mock-only',
    resend_sender_email: 'site@example.com',
    email_provider: 'resend',
  });
  let code = '';
  t.mock.method(
    ResendProvider.prototype,
    'sendEmail',
    async (message: { text: string }) => {
      code = message.text.match(/\d{6}/)![0];
      return { success: true };
    }
  );
  t.mock.method(
    PaymentManager.prototype,
    'createPayment',
    async ({ order }: { order: { orderNo: string } }) => ({
      provider: 'stripe',
      checkoutInfo: {
        sessionId: order.orderNo,
        checkoutUrl: 'https://checkout.example.test/' + order.orderNo,
      },
      checkoutResult: {},
    })
  );
  const handler = (Route.options as any).server.handlers.POST;
  const posts = await import('../src/modules/guest-posts/service');
  const postRoute = await import('../src/routes/api/guest-posts/$id/checkout');
  const products = listPricingProducts();
  assert(products.length > 0);
  for (const [i, product] of products.entries()) {
    const ip = '192.0.2.' + (i + 50);
    const g = await attempt(ip);
    const email = 'fixture' + i + '@example.com';
    await verify(g.request, { email, purpose: 'bind' });
    const b = await verify(g.request, { email, purpose: 'bind', code });
    const request = new Request('http://localhost:3000/api/payment/checkout', {
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        cookie: b.cookie!.split(';')[0],
        'cf-connecting-ip': ip,
        'x-real-ip': ip,
      },
      body: JSON.stringify({
        product_id: product.productId,
        payment_provider: 'stripe',
        price: 1,
        credits: 99999999,
        userId: 'other',
      }),
    });
    const id =
      product.kind === 'guest_post'
        ? await posts.createGuestPost({
            userId: g.visitor.owner,
            authorName: 'Visitor',
            productId: product.productId,
            input: {
              title: 'Visitor test ' + i,
              description: 'fixture',
              content: 'sample '.repeat(30),
            },
          })
        : undefined;
    if (id)
      await assert.rejects(
        posts.getPayableGuestPost(id, 'another', { minWords: 10 })
      );
    const response = id
      ? await (postRoute.Route.options as any).server.handlers.POST({
          request,
          params: { id },
        })
      : await handler({ request });
    const result = await response.json();
    assert.equal(result.code, 0, result.message);
    const [item] = await db()
      .select()
      .from(schema.order)
      .where(eq(schema.order.userId, g.visitor.owner));
    assert.equal(item.amount, product.priceInCents);
    assert.equal(item.userEmail, email);
    const now = new Date();
    const receipt = {
      paymentStatus: 'paid',
      paymentResult: {},
      paymentInfo: {
        transactionId: item.orderNo,
        paymentAmount: item.amount,
        paymentCurrency: item.currency,
        paymentEmail: 'different@example.com',
        paidAt: now,
      },
      ...(product.plan
        ? {
            subscriptionId: 'sub_' + item.orderNo,
            subscriptionInfo: {
              status: 'active',
              amount: item.amount,
              currency: item.currency,
              interval: product.plan.interval,
              intervalCount: 1,
              currentPeriodStart: now,
              currentPeriodEnd: new Date(Date.now() + 86400000),
            },
          }
        : {}),
    };
    await settleCheckoutOrder(item, receipt, 'stripe');
    await settleCheckoutOrder(item, receipt, 'stripe');
    assert.equal(await getBalance(item.userId), product.credits);
    if (id)
      assert.equal(
        (await posts.getGuestPost(id, g.visitor.owner))?.submission.status,
        'submitted'
      );
    assert.equal((await row(schema.guestIdentity, item.userId)).email, email);
  }
});

test('daily rotation, non-stackable overlapping activities, device restrictions and no-cookie replay', async () => {
  await configure(cfg);
  const a = await attempt('192.0.2.101');
  const daily = { ...campaign, daily: true, end: '2098-01-01T00:00:00.000Z' };
  await db()
    .insert(promotionCampaign)
    .values({ id: 'daily', revision: 1, data: JSON.stringify(daily) });
  const first = await quote(a);
  assert.equal(first.campaign, 'daily');
  assert(
    first.limits.counters.some(([key]) =>
      key.startsWith('daily:' + dayKey('UTC') + ':device:')
    )
  );
  await admit('daily-run', a);
  await atomic(await settlement('daily-run', true, 0));
  assert.equal((await quote(a)).campaign, 'trial');
  const ticket = await logout(a.visitor, false);
  const request = req(ticket.split(';')[0], '192.0.2.102');
  assert.equal(await visitor(request), null);
  const restored = await visitor(
    req((await initialize(request)).split(';')[0])
  );
  assert.equal(restored?.device, a.visitor.device);
  await db()
    .insert(riskRule)
    .values({
      id: 'device:' + a.visitor.device,
      revision: 1,
      data: new Date(Date.now() + 60000).toISOString(),
    });
  await assert.rejects(quote({ ...a, visitor: restored! }), /restricted/);
  assert.equal((await quote({ ...a, paid: true })).campaign, 'paid');
});
test('policy pause invalidates a quote in flight, disallowed tools and costs fail closed', async () => {
  const a = await attempt('192.0.2.120');
  const quoted = await quote(a);
  await assert.rejects(quote({ ...a, offer: { ...offer, maxCost: 11 } }));
  await assert.rejects(quote({ ...a, offer: { ...offer, tool: 'other' } }));
  await configure({ ...cfg, paused: true });
  await assert.rejects(
    reserve(
      'race',
      a.visitor.owner,
      quoted.campaign,
      quoted.cost,
      quoted.limits,
      quoted.checks
    )
  );
  assert.equal(await row(promotionReservation, 'race'), undefined);
});

test('only dedicated management permissions allow changing access, campaigns and restrictions', async () => {
  const { executeAdmin, findOperation } =
    await import('../src/server/admin/execute');
  const actor = {
    userId: 'fixture',
    permissions: ['admin.settings.write', 'admin.guest.read'],
  };
  for (const key of ['guest_configure', 'guest_campaign', 'guest_restrict']) {
    await assert.rejects(
      executeAdmin(findOperation(key), {}, actor),
      /Forbidden/
    );
  }
});
test('switches are independent; five wrong attempts lock a code and origin checks reject third parties', async () => {
  await configure({ ...cfg, submit: false, purchase: true });
  const guest = await attempt('192.0.2.131');
  assert.equal(await businessSession(guest.request, 'submit'), null);
  const email = 'bound@example.com',
    code = '643128';
  const id = digest(JSON.stringify(['bind', email, guest.visitor.id]));
  const item = {
    id,
    digest: digest(id + code),
    expires: new Date(Date.now() + 60000).toISOString(),
    attempts: 0,
  };
  await db().insert(guestVerification).values(item);
  for (let n = 0; n < 5; n++)
    await assert.rejects(
      verify(guest.request, { purpose: 'bind', email, code: '111111' })
    );
  await assert.rejects(verify(guest.request, { purpose: 'bind', email, code }));
  await db()
    .update(guestVerification)
    .set({ attempts: 0, expires: new Date(0).toISOString() })
    .where(eq(guestVerification.id, id));
  await assert.rejects(verify(guest.request, { purpose: 'bind', email, code }));
  await db()
    .update(guestVerification)
    .set({ expires: item.expires })
    .where(eq(guestVerification.id, id));
  const out = await verify(guest.request, { purpose: 'bind', email, code });
  const r = req(out.cookie!.split(';')[0], '192.0.2.131');
  assert.equal(
    (await businessSession(r, 'purchase'))?.user.id,
    guest.visitor.owner
  );
  assert.equal(await businessSession(r, 'submit'), null);
  await configure(cfg);
  assert.equal(
    (await businessSession(r, 'submit'))?.user.id,
    guest.visitor.owner
  );
  assert.equal(await businessSession(r, 'purchase'), null);
  r.headers.set('origin', 'https://different.example.test');
  assert.equal(await visitor(r), null);
});
test('recovery keeps local activity only on explicit confirmation and rejects concurrent replays', async () => {
  const email = 'bound@example.com';
  const g = await attempt('192.0.2.132');
  const code = '353519',
    id = digest(JSON.stringify(['recover', email, '']));
  await db()
    .insert(guestVerification)
    .values({
      id,
      digest: digest(id + code),
      expires: new Date(Date.now() + 60000).toISOString(),
      attempts: 0,
    });
  const data = { purpose: 'recover' as const, email, code };
  const result = await verify(g.request, data);
  assert.equal(result.choices?.length, 1);
  assert.equal(await row(schema.guestIdentity, g.visitor.owner), undefined);
  const claims = await Promise.allSettled(
    [1, 2].map(() =>
      verify(g.request, {
        ...data,
        owner: result.choices![0].id,
        keepCurrent: true,
      })
    )
  );
  assert.equal(claims.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await row(schema.guestIdentity, g.visitor.owner)).email, email);
});

const { grant, getBalance } = await import('../src/modules/credits/service');
const storage = {
  async putPrivate() {
    throw Error('unexpected upload');
  },
  async getReadUrl() {
    return '';
  },
};
function submission(a: Awaited<ReturnType<typeof attempt>>, paid = true) {
  return {
    guest: { ...a, paid },
    userId: a.visitor.owner,
    model: 'fixture',
    provider: 'mock',
    mediaType: 'text' as const,
    prompt: 'example',
    costCredits: 10,
    generate: async () => ({
      status: 'success' as const,
      actualCost: 7,
      content: { texts: ['done'], images: [] },
    }),
  };
}
test('paid guest settles positive supplier invoices and refunds failed generation once', async () => {
  const a = await attempt('192.0.2.151');
  const input = submission(a);
  const deps = {
    storage,
    moderation: {
      async review() {
        return ['allow' as const];
      },
    },
  };
  const before = await row(promotionBudget, 'site');
  await grant({ userId: input.userId, credits: 20 });
  const result = await submitModeratedTask(deps, input);
  assert(result.code === 'accepted');
  assert.equal((await findTask(result.taskId))?.status, 'success');
  assert.equal((await row(promotionReservation, result.taskId)).cost, 0);
  assert.deepEqual(
    readTaskEntry((await row(schema.taskRun, result.taskId)).parameters, true),
    {
      tool: offer.tool,
      guest: 'paid',
    }
  );
  const failed = await submitModeratedTask(deps, {
    ...input,
    generate: async () => ({ status: 'failed', actualCost: 3 }),
  });
  assert(failed.code === 'accepted');
  const task = await findTask(failed.taskId);
  assert(task && task.status === 'failed');
  await finishModeratedTask(task, {
    failure: 'generation_failed',
    actualCost: 3,
  });
  assert.equal(await getBalance(input.userId), 10);
  assert.equal((await row(promotionUsage, 'slot:' + input.userId)).used, 0);
  assert.deepEqual(await row(promotionBudget, 'site'), before);
});

test('only a funded paid guest reaches review even with concurrent submissions; rejection releases the charge', async () => {
  const a = await attempt('192.0.2.152');
  const input = submission(a);
  let calls = 0;
  const deps = {
    storage,
    moderation: {
      async review() {
        calls++;
        return ['allow' as const];
      },
    },
  };
  await assert.rejects(
    submitModeratedTask(deps, input),
    /Insufficient credits/
  );
  assert.equal(calls, 0);
  await grant({ userId: input.userId, credits: 10 });
  const denied = await submitModeratedTask(
    {
      storage,
      moderation: {
        async review() {
          return ['block' as const];
        },
      },
    },
    input
  );
  assert.equal(denied.code, 'input_blocked');
  assert.equal(await getBalance(input.userId), 10);
  await configure({ ...cfg, concurrency: 5 });
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => submitModeratedTask(deps, input))
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(calls, 2); // one input and one output
    assert.equal(await getBalance(input.userId), 0);
  } finally {
    await configure(cfg);
  }
});

test('linked guest never buys on the account while viewing guest orders', async (t) => {
  const { getAuth } = await import('../src/core/auth');
  const { linkAccount } = await import('../src/server/guest/identity');
  const a = await attempt('192.0.2.153');
  const email = 'linked@example.test';
  await db()
    .insert(schema.guestIdentity)
    .values({ id: a.visitor.owner, email, created: new Date().toISOString() });
  const g = await visitor(a.request);
  assert(g);
  t.mock.method(getAuth().api, 'getSession', async () => ({
    user: { id: 'registered', email, emailVerified: true },
  }));
  await linkAccount(a.request, g, true);
  assert.equal(await businessSession(a.request, 'purchase'), null);
  assert.equal((await businessSession(a.request, 'read'))?.user.id, g.owner);
  await configure({ ...cfg, purchase: true });
  for (const mode of ['purchase', 'read'] as const)
    assert.equal((await businessSession(a.request, mode))?.user.id, g.owner);
  await linkAccount(a.request, g, false);
  await configure(cfg);
  for (const mode of ['purchase', 'read'] as const)
    assert.equal(
      (await businessSession(a.request, mode))?.user.id,
      'registered'
    );
});

test('purchase-only and paused sites require trusted network; missing headers never consume a shared quota', async () => {
  const admin = await import('../src/server/admin/handlers/guest');
  const previous = process.env.GUEST_IP_HEADER;
  try {
    for (const submit of [false, true]) {
      const settings = { ...cfg, submit, purchase: true, paused: true };
      await configure(settings);
      delete process.env.GUEST_IP_HEADER;
      const request = new Request('http://localhost:3000', {
        method: 'POST',
        body: JSON.stringify({
          ...settings,
          revision: (await policy()).revision,
        }),
      });
      const reply = await (
        await admin.configure({ request } as Parameters<
          typeof admin.configure
        >[0])
      ).json();
      assert.match(reply.message, /GUEST_IP_HEADER/);
      await assert.rejects(initialize(req()), /guest_network_unavailable/);
      process.env.GUEST_IP_HEADER = 'x-real-ip';
      await assert.rejects(
        initialize(req('', 'invalid')),
        /guest_network_unavailable/
      );
      await assert.rejects(
        verify(req('', ''), {
          purpose: 'recover',
          email: 'missing@example.test',
        }),
        /guest_network_unavailable/
      );
      assert(await attempt('192.0.2.154'));
    }
    const rows = await db().select().from(promotionUsage);
    assert(!rows.some((r: { id: string }) => r.id.endsWith(':unknown')));
  } finally {
    process.env.GUEST_IP_HEADER = previous;
    await configure(cfg);
  }
});

test('free review costs are charged only after dispatch to the adapter', async () => {
  const a = await attempt('192.0.2.155');
  const before = await row(promotionBudget, 'site');
  // Existing settings can lose credentials after a deployment.
  await db()
    .insert(schema.config)
    .values([
      { name: 'moderation_enabled', value: 'true' },
      { name: 'moderation_provider', value: 'openai' },
    ]);
  const input = submission(a, false);
  assert.equal(
    (await submitModeratedTask({ storage }, input)).code,
    'moderation_unavailable'
  );
  assert.deepEqual(await row(promotionBudget, 'site'), before);
  const blocked = await submitModeratedTask(
    {
      storage,
      moderation: {
        async review() {
          return ['block' as const];
        },
      },
    },
    input
  );
  assert.equal(blocked.code, 'input_blocked');
  assert.equal(
    (await row(promotionBudget, 'site')).spent,
    before.spent + offer.reviewCost
  );
});

test('over-budget receipt stops before output review and storage, including refresh, restart and callback replay', async () => {
  const { createModeratedTaskPoller } =
    await import('../src/server/ai-tasks/polling');
  const { settleModeratedTask } =
    await import('../src/server/ai-tasks/moderation');
  const { findTaskRun } = await import('../src/modules/tasks/service');
  const a = await attempt('192.0.2.156');
  let queries = 0,
    reviews = 0,
    uploads = 0;
  const providerTaskId = 'over-budget';
  const generation = {
    status: 'success' as const,
    actualCost: 11,
    content: {
      texts: [],
      images: [{ mimeType: 'image/png' as const, bytes: new Uint8Array([1]) }],
    },
  };
  const options = {
    key: 'billing_test',
    provider: 'mock',
    storage: {
      ...storage,
      async putPrivate() {
        uploads++;
      },
    },
    moderation: {
      async review() {
        reviews++;
        return ['allow' as const];
      },
    },
    async query() {
      queries++;
      return { providerTaskId, generation };
    },
  };
  const poller = createModeratedTaskPoller(options);
  const restart = createModeratedTaskPoller(options);
  try {
    const result = await submitModeratedTask(poller.deps, {
      ...submission(a, false),
      generate: async () => ({ status: 'processing', providerTaskId }),
    });
    assert(result.code === 'accepted');
    const taskId = result.taskId;
    const held = await row(promotionBudget, 'site');
    await poller.refresh(a.visitor.owner, taskId);
    await restart.resume();
    await restart.refresh(a.visitor.owner, taskId);
    await settleModeratedTask(restart.deps, {
      provider: 'mock',
      providerTaskId,
      taskId,
      generation: { ...generation, actualCost: 1 },
    });
    const run = await findTaskRun(taskId);
    assert.equal(run?.status, 'waiting');
    assert.equal(run?.anomaly, 'cost_review');
    assert.equal(
      JSON.parse((await findTask(taskId))!.taskInfo!).costReview,
      true
    );
    assert.equal((await row(promotionReservation, taskId)).state, 'held');
    assert.deepEqual(await row(promotionBudget, 'site'), held);
    assert.deepEqual([queries, reviews, uploads], [1, 1, 0]);
  } finally {
    poller.stop();
    restart.stop();
  }
});
