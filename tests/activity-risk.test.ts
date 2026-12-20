import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), 'ops-risk-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(dir, 'local.db'),
  VITE_APP_URL: 'http://localhost:3000',
  AUTH_SECRET: 'isolated-ops-risk-fixture-only',
  GUEST_IP_HEADER: 'x-real-ip',
  NODE_ENV: 'test',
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
const {
  riskRule,
  promotionUsage,
  riskEvent,
  promotionCampaign,
  promotionBudget,
  promotionReservation,
} = await import('../src/config/db/schema');
const { eq } = await import('drizzle-orm');
const { admit, rejectReservation } =
  await import('../src/server/guest/activity');
const { defaults } = await import('../src/lib/guest-policy');
after(async () => {
  db().$client.close();
  await rm(dir, { recursive: true, force: true });
});

const id = '665405f7-f4c4-4ebe-8d2d-6399802ac012';
const id2 = '665405f7-f4c4-4ebe-8d2d-6399802ac013';
const key = 'activity-risk-v5';
const ref = 'guest:' + id;
const device = 'synthetic-browser';
const request = new Request('http://localhost:3000', {
  headers: { 'x-real-ip': '192.0.2.42' },
});
const lib = await import('../src/lib/activity-admin');

test('default off, scope is typed, and either Beijing-day threshold can trigger', () => {
  assert.equal(
    typeof lib.riskDecision,
    'function',
    'expected server/client shared policy decision'
  );
  assert.equal(
    lib.riskDecision({ ...lib.riskDefaults, refs: [ref] }, ref, true, 5, 10)
      .result,
    'disabled'
  );
  const cfg = { ...lib.riskDefaults, enabled: true, refs: [ref] };
  assert.equal(
    lib.riskConfig.safeParse({ ...cfg, refs: ['purchase:' + id] }).success,
    false
  );
  assert.equal(
    lib.riskConfig.safeParse({ ...cfg, refs: [ref, ref] }).success,
    false
  );
  assert.equal(
    lib.riskDecision(cfg, 'guest:' + id2, true, 99, 99).result,
    'unlinked'
  );
  assert.equal(lib.riskDecision(cfg, ref, false, 99, 99).result, 'inactive');
  assert.deepEqual(lib.riskDecision(cfg, ref, true, 0, cfg.ip), {
    result: 'verify',
    signal: 'ip',
  });
  assert.deepEqual(lib.riskDecision(cfg, ref, true, cfg.device, cfg.ip), {
    result: 'verify',
    signal: 'both',
  });
  assert.equal(
    lib.beijingDay(Date.parse('2026-12-19T15:59:59.999Z')),
    '2026-12-19'
  );
  assert.equal(
    lib.beijingDay(Date.parse('2026-12-19T16:00:00Z')),
    '2026-12-20'
  );
});

test('parallel guest submissions cannot exceed linked network threshold or precharge rejected requests', async () => {
  await db()
    .insert(riskRule)
    .values([
      {
        id: 'site',
        revision: 1,
        data: JSON.stringify({
          ...defaults,
          submit: true,
          paused: false,
          budget: 1000,
        }),
      },
      {
        id: key,
        revision: 1,
        data: JSON.stringify({
          enabled: true,
          device: 1,
          ip: 1,
          action: 'block',
          refs: [ref],
        }),
      },
    ]);
  const candidate = {
    name: 'V5 trial',
    status: 'active',
    start: '2020-01-01T00:00:00Z',
    end: '2099-01-01T00:00:00Z',
    daily: false,
    n: 10,
    ip: 10,
    tools: [],
    models: [],
    specs: [],
    quantity: 1,
    dayCount: 100,
    dayBudget: 100,
    budget: 100,
    maxCost: 10,
    alert: 80,
  };
  await db()
    .insert(promotionCampaign)
    .values({ id, revision: 1, data: JSON.stringify(candidate) });
  const make = (owner: string, suffix: string) => ({
    request,
    visitor: {
      id: owner,
      owner,
      email: '',
      device: device + suffix,
      linkedUser: null,
      expires: '2099-01-01',
      created: '2026-01-01',
    },
    offer: {
      tool: 'fixture',
      model: 'stub',
      spec: 'small',
      quantity: 1,
      maxCost: 10,
      reviewCost: 0,
    },
    paid: false,
  });
  const outcomes = await Promise.allSettled([
    admit('a', make('owner-a', 'a')),
    admit('b', make('owner-b', 'b')),
  ]);
  assert.equal(outcomes.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(
    (outcomes.find((r) => r.status === 'rejected') as PromiseRejectedResult)
      .reason.message,
    'activity_risk_blocked'
  );
  const reservations = await db().select().from(promotionReservation);
  assert.equal(reservations.length, 1);
  const [budget] = await db()
    .select()
    .from(promotionBudget)
    .where(eq(promotionBudget.id, id));
  assert.equal(budget.held, 10);
  const events = await db().select().from(riskEvent);
  assert(events.some((e: { reason: string }) => e.reason.startsWith('v5|')));
  assert.doesNotMatch(
    JSON.stringify(events),
    /192\.0\.2\.42|synthetic-browser/
  );
  await rejectReservation(reservations[0].id, 0);
  await admit('c', make('owner-c', 'c'));
});

test('linked daily and one-time reward claims require a trusted browser and preserve the ledger after failed challenges', async () => {
  const { claimReward } = await import('../src/server/rewards/claim');
  const { user, rewardCampaign, rewardClaim } =
    await import('../src/config/db/schema');
  const people = ['red-a', 'red-b', 'red-c', 'red-d'];
  await db()
    .insert(user)
    .values(
      people.map((id) => ({
        id,
        type: 'user',
        name: id,
        email: id + '@example.test',
        emailVerified: true,
      }))
    );
  const config = {
    en: 'An award',
    zh: '活动奖励',
    descriptionEn: '',
    descriptionZh: '',
    image: '',
    amount: 1,
    dailyCap: 10,
    totalCap: 100,
    start: '2020-01-01T00:00:00Z',
    end: '2099-01-01T00:00:00Z',
    offset: 480,
    sort: 0,
    expiry: 'forever',
    days: 7,
    until: '',
  };
  const { rewardConfig } = await import('../src/lib/rewards');
  for (const [rid, kind] of [
    [id, 'daily'],
    [id2, 'once'],
  ]) {
    await db()
      .insert(rewardCampaign)
      .values({
        id: rid,
        revision: 1,
        status: 'active',
        issued: 0,
        config: JSON.stringify(rewardConfig.parse({ ...config, kind })),
      });
  }
  await db()
    .update(riskRule)
    .set({
      revision: 2,
      data: JSON.stringify({
        enabled: true,
        device: 1,
        ip: 10,
        action: 'verify',
        refs: ['reward:' + id, 'reward:' + id2],
      }),
    })
    .where(eq(riskRule.id, key));
  await db()
    .update(riskRule)
    .set({
      data: JSON.stringify({ ...defaults, siteKey: 'local-public-test-key' }),
    })
    .where(eq(riskRule.id, 'site'));
  const take = (rid: string, person: string, cookie = '', token?: string) =>
    claimReward(
      rid,
      person,
      new Request(request, { headers: { 'x-real-ip': '192.0.2.42', cookie } }),
      token
    );
  let cookie = '';
  await assert.rejects(
    take(id, people[0]),
    (e: Error & { cookie?: string }) => {
      cookie = e.cookie?.split(';')[0] ?? '';
      return e.message === 'reward_device_required' && !!cookie;
    }
  );
  assert.equal((await take(id, people[0], cookie)).amount, 1);
  assert.equal((await take(id, people[0], cookie)).repeated, true);
  assert.equal((await take(id2, people[2], cookie)).amount, 1);
  await assert.rejects(
    take(id, people[1], cookie),
    /activity_risk_unavailable/
  );
  process.env.TURNSTILE_SECRET_KEY = 'local-synthetic-secret';
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(
      url,
      'https://challenges.cloudflare.com/turnstile/v0/siteverify'
    );
    calls++;
    const challenge = (init?.body as URLSearchParams).get('response');
    return Response.json({
      success: true,
      hostname: 'localhost',
      action: challenge === 'bad' ? 'guest_trial' : 'reward_claim',
    });
  };
  try {
    await assert.rejects(take(id, people[1], cookie), /challenge_required/);
    assert.equal(calls, 0);
    await assert.rejects(
      take(id, people[1], cookie, 'bad'),
      /challenge_required/
    );
    assert.equal((await db().select().from(rewardClaim)).length, 2);
    assert.equal((await take(id, people[1], cookie, 'good')).amount, 1);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = oldFetch;
    delete process.env.TURNSTILE_SECRET_KEY;
  }
});

test('detection simulation is a read-only operation and writes require dedicated read and write grants', async () => {
  const { adminOperations } = await import('../src/lib/admin-operations');
  const { canOperate } = await import('../src/server/admin/auth');
  const simulation = adminOperations.find(
    (op) => op.name === 'activity_risk_simulate'
  );
  const write = adminOperations.find((op) => op.name === 'activity_risk_write');
  assert(simulation && write, 'dedicated risk operations are discoverable');
  assert.equal(simulation.readOnly, true);
  assert.equal(
    simulation.schema.safeParse({ ref: 'purchase:' + id, device: 0, ip: 0 })
      .success,
    false
  );
  assert.equal(
    simulation.schema.safeParse({ ref, device: -1, ip: 0 }).success,
    false
  );
  const actor = (permissions: string[]) => ({
    kind: 'session' as const,
    userId: 'fixture',
    permissions,
  });
  assert.equal(canOperate(actor([write.permission]), write.permission), false);
  assert.equal(
    canOperate(
      actor([simulation.permission, 'admin.activity-risk.*']),
      write.permission
    ),
    false
  );
  assert.equal(
    canOperate(
      actor([simulation.permission, write.permission]),
      write.permission
    ),
    true
  );
  const { simulate } =
    await import('../src/server/admin/handlers/activity-risk');
  const before = await db().select().from(promotionUsage);
  const response = await simulate({
    actor: actor([simulation.permission]),
    params: {},
    request: new Request(
      'http://localhost/api/admin/activity-risk/simulate?ref=' +
        encodeURIComponent('reward:' + id) +
        '&device=1&ip=0'
    ),
  });
  assert.equal((await response.json()).data.result, 'verify');
  assert.deepEqual(await db().select().from(promotionUsage), before);
});

test('an explicit open-ended guest campaign keeps its total usage limit', async () => {
  const { campaignSchema } = await import('../src/lib/guest-policy');
  const { eligible } = await import('../src/server/guest/activity');
  const [old] = await db()
    .select()
    .from(promotionCampaign)
    .where(eq(promotionCampaign.id, id));
  const next = { ...JSON.parse(old.data), end: '', totalCount: 1 };
  assert(
    campaignSchema.safeParse(next).success,
    'an explicit empty end is a valid unlimited schedule'
  );
  assert.equal(
    eligible(next, {
      tool: 'stub',
      model: '',
      spec: '',
      quantity: 1,
      maxCost: 0,
      reviewCost: 0,
    }),
    true
  );
  assert.equal(
    campaignSchema.safeParse({ ...next, end: 'bad' }).success,
    false
  );
});

test('overview reports seven actual Beijing days with separate reward credits and settled guest costs', async () => {
  const { dashboard } = await import('../src/modules/rewards/service');
  const { GET } = await import('../src/server/admin/handlers/guest');
  const report = await dashboard();
  assert.equal(
    report.trend?.length,
    7,
    'seven-day series from persisted reward claims'
  );
  assert.equal(report.trend.at(-1)?.credits, 3);
  const guest = (await (await GET()).json()).data;
  assert.equal(guest.trend.length, 7);
  assert.equal(guest.trend.at(-1).day, report.trend.at(-1)?.day);
  assert.equal(
    guest.trend.at(-1).spent,
    0,
    'held cost does not count as settled cost'
  );
  assert.equal(guest.trend.at(-1).attempts, 2);
});

test('ongoing check-in accepts rolling expiry but a one-time claim stays time-limited', async () => {
  const { rewardCampaign } = await import('../src/config/db/schema');
  const { rewardConfig } = await import('../src/lib/rewards');
  const { open } = await import('../src/modules/rewards/policy');
  const [item] = await db()
    .select()
    .from(rewardCampaign)
    .where(eq(rewardCampaign.id, id));
  const c = { ...JSON.parse(item.config), end: '' };
  assert(rewardConfig.safeParse(c).success);
  assert(open(c, Date.parse('2200-01-01T00:00:00Z')));
  assert.equal(rewardConfig.safeParse({ ...c, kind: 'once' }).success, false);
  assert.equal(
    rewardConfig.safeParse({
      ...c,
      expiry: 'fixed',
      until: '2099-01-01T00:00:00Z',
    }).success,
    false
  );
});

test('a challenged free submission reaches task acceptance only after the mocked verification succeeds', async () => {
  const { submitModeratedTask } =
    await import('../src/server/ai-tasks/moderation');
  const { initialize, visitor } = await import('../src/server/guest/identity');
  const { findTaskRun } = await import('../src/modules/tasks/service');
  const { taskRequest } = await import('../src/config/db/schema');
  const { quote } = await import('../src/server/guest/activity');
  await db()
    .update(riskRule)
    .set({
      revision: 3,
      data: JSON.stringify({
        enabled: true,
        device: 1,
        ip: 1,
        action: 'verify',
        refs: [ref],
      }),
    })
    .where(eq(riskRule.id, key));
  await db()
    .update(riskRule)
    .set({
      data: JSON.stringify({
        ...defaults,
        submit: true,
        paused: false,
        budget: 1000,
        siteKey: 'isolated-public-key',
      }),
    })
    .where(eq(riskRule.id, 'site'));
  const first = await initialize(request);
  const requestWithCookie = new Request(request, {
    headers: { cookie: first.split(';')[0], 'x-real-ip': '192.0.2.42' },
  });
  const actor = await visitor(requestWithCookie);
  assert(actor);
  const guest = {
    visitor: actor,
    request: requestWithCookie,
    offer: {
      tool: 'fixture',
      model: 'stub',
      spec: 'small',
      quantity: 1,
      maxCost: 10,
      reviewCost: 0,
    },
    paid: false,
  };
  let reviews = 0,
    generations = 0,
    calls = 0;
  const taskId = crypto.randomUUID();
  const input = {
    requestId: taskId,
    userId: actor.owner,
    mediaType: 'image' as const,
    provider: 'mock',
    model: 'stub',
    prompt: 'synthetic test',
    guest,
    generate: async () => {
      generations++;
      return { status: 'failed' as const, actualCost: 0 };
    },
  };
  const deps = {
    moderation: {
      async review() {
        reviews++;
        return ['allow' as const];
      },
    },
    storage: {
      async putPrivate() {
        throw Error('unexpected private upload');
      },
      async getReadUrl() {
        return '';
      },
    },
  };
  process.env.TURNSTILE_SECRET_KEY = 'isolated-guest-test-key';
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(
      url,
      'https://challenges.cloudflare.com/turnstile/v0/siteverify'
    );
    calls++;
    return Response.json({
      success: (init?.body as URLSearchParams).get('response') === 'good',
      hostname: 'localhost',
      action: 'guest_trial',
    });
  };
  try {
    assert.equal(
      (await quote(guest)).verify,
      false,
      'V5 alone never renders a challenge through a quote'
    );
    const reservations = await db().select().from(promotionReservation);
    await assert.rejects(
      submitModeratedTask(deps, input),
      /challenge_required/
    );
    assert.equal(await findTaskRun(taskId), undefined);
    assert.deepEqual(
      await db().select().from(promotionReservation),
      reservations
    );
    assert.deepEqual([calls, reviews, generations], [0, 0, 0]);
    assert(
      (await db().select().from(taskRequest)).some(
        (entry: typeof taskRequest.$inferSelect) =>
          entry.id === taskId && entry.reason === 'guest_limit'
      )
    );
    const result = await submitModeratedTask(deps, {
      ...input,
      guest: { ...guest, token: 'good' },
    });
    assert.equal(result.code, 'accepted');
    assert.deepEqual([calls, reviews, generations], [1, 1, 1]);
    assert.equal((await findTaskRun(result.taskId))?.status, 'failed');
  } finally {
    globalThis.fetch = oldFetch;
    delete process.env.TURNSTILE_SECRET_KEY;
  }
});

test('a guest can discover check-in without learning a future schedule or claiming to a guest wallet', async () => {
  const { initialize } = await import('../src/server/guest/identity');
  const { create, change } = await import('../src/modules/rewards/service');
  const { Route: rewardsRoute } = await import('../src/routes/api/rewards');
  const { Route: claimRoute } = await import('../src/routes/api/rewards/claim');
  const { rewardCampaign } = await import('../src/config/db/schema');
  const [current] = await db()
    .select()
    .from(rewardCampaign)
    .where(eq(rewardCampaign.id, id));
  const scheduled = await create({
    ...JSON.parse(current.config),
    en: 'Future activity',
    zh: '未来活动',
    start: '2090-01-01T00:00:00.000Z',
  });
  await change(scheduled, 1, 'publish');
  const cookie = (await initialize(request)).split(';')[0];
  const url = 'http://localhost:3000/api/rewards';
  type Handler = (context: { request: Request }) => Promise<Response>;
  const get = (rewardsRoute.options.server?.handlers as { GET: Handler }).GET;
  const post = (claimRoute.options.server?.handlers as { POST: Handler }).POST;
  const headers = { cookie, 'x-real-ip': '192.0.2.42' };
  const response = await get({ request: new Request(url, { headers }) });
  assert.equal(response.status, 200);
  const { data } = await response.json();
  assert.equal(data.identity, 'guest');
  assert(data.offers.some((offer: { id: string }) => offer.id === id));
  assert.doesNotMatch(
    JSON.stringify(data),
    /2090-01-01|Future activity|totalCap|dailyCap/
  );
  const claim = await post({
    request: new Request(url + '/claim', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }),
  });
  assert.equal(claim.status, 403);
});
