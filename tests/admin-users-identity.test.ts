import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const directory = await mkdtemp(join(tmpdir(), 'admin-users-identity-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: 'file:' + join(directory, 'identity.db'),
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
const schema = await import('../src/config/db/schema');
const { executeAdmin, findOperation } =
  await import('../src/server/admin/execute');

const identities = [
  {
    id: 'tagged',
    name: 'Tagged',
    utmSource: 'newsletter',
    utmMedium: 'email',
    utmCampaign: 'winter',
    referrer: 'https://referral.test/article',
  },
  {
    id: 'referred',
    name: 'Referred',
    referrer: 'https://Referral.test/article',
  },
  {
    id: 'referred-again',
    name: 'Referred again',
    utmSource: '  ',
    referrer: 'http://referral.test/elsewhere',
  },
  { id: 'direct', name: 'Direct' },
  { id: 'agent', name: 'Agent', type: 'agent' },
  {
    id: 'guest-owner',
    name: 'Guest',
    type: 'guest',
    email: 'owner@guest.invalid',
  },
].map((identity) => ({ email: `${identity.id}@example.test`, ...identity }));
const guestEmail = 'bound@example.test';
await db().insert(schema.user).values(identities);
await db().insert(schema.guestIdentity).values({
  id: 'guest-owner',
  email: guestEmail,
  created: new Date().toISOString(),
});
await db()
  .insert(schema.role)
  .values([
    { id: 'admin-role', name: 'admin', title: 'Admin', status: 'active' },
    {
      id: 'disabled-role',
      name: 'disabled',
      title: 'Disabled',
      status: 'disabled',
    },
  ]);
await db()
  .insert(schema.userRole)
  .values([
    { id: 'active-role', userId: 'tagged', roleId: 'admin-role' },
    {
      id: 'expired-role',
      userId: 'referred',
      roleId: 'admin-role',
      expiresAt: new Date(0),
    },
    { id: 'inactive-role', userId: 'direct', roleId: 'disabled-role' },
  ]);
const owners = ['tagged', 'guest-owner'];
await db()
  .insert(schema.order)
  .values(
    owners.map((userId) => ({
      id: `order-${userId}`,
      orderNo: `order-${userId}`,
      userId,
      status: 'created',
      amount: 100,
      currency: 'USD',
      paymentProvider: 'fixture',
      checkoutInfo: '{}',
    }))
  );
await db().insert(schema.credit).values({
  id: 'test-credit',
  userId: 'tagged',
  orderNo: 'order-tagged',
  credits: 45,
  remainingCredits: 45,
  transactionType: 'grant',
  status: 'active',
  transactionNo: 'test-grant',
});
await db()
  .insert(schema.aiTask)
  .values(
    owners.map((userId) => ({
      id: `ai-${userId}`,
      userId,
      mediaType: 'image',
      provider: 'fixture',
      model: 'fixture',
      prompt: 'fixture',
      status: 'success',
    }))
  );
await db()
  .insert(schema.taskRun)
  .values(
    owners.map((userId) => ({
      id: 'ai-' + userId,
      requestId: 'run-' + userId,
      userId,
      typeKey: 'ai',
      category: 'ai',
      stage: 'delivery',
      status: 'success',
      createdAt: new Date(),
      updatedAt: new Date(),
      version: 1,
    }))
  );
await db()
  .insert(schema.subscription)
  .values(
    owners.map((userId) => ({
      id: `subscription-${userId}`,
      subscriptionNo: `subscription-${userId}`,
      subscriptionId: `provider-${userId}`,
      userId,
      status: 'active',
      paymentProvider: 'fixture',
    }))
  );
await db()
  .insert(schema.ticket)
  .values(
    owners.map((userId) => ({
      id: `ticket-${userId}`,
      userId,
      title: 'Support fixture',
    }))
  );
await db()
  .insert(schema.taskRequest)
  .values(
    [...owners, null].map((userId) => ({
      id: `rejected-${userId}`,
      userId,
      typeKey: 'ai',
      stage: 'validation',
      reason: 'invalid_input',
      durationMs: 1,
      createdAt: new Date(),
    }))
  );
after(async () => {
  db().$client.close();
  await rm(directory, { recursive: true, force: true });
});

async function admin(
  operation: string,
  input: Record<string, unknown> = {},
  permissions = ['*']
) {
  const response = await executeAdmin(findOperation(operation), input, {
    userId: 'tagged',
    permissions,
  });
  const body = await response.json();
  assert.equal(response.status, 200, body.message);
  assert.equal(body.code, 0, body.message);
  return body.data;
}

const ids = ({ items }: { items: { id: string }[] }) =>
  items.map(({ id }) => id).sort();

test('users return funnel attribution and filter independently by source and effective role', async () => {
  const all = await admin('users_list', {}, ['admin.users.read']);
  assert.equal(all.total, 4);
  assert.deepEqual(
    all.activeRoles.map(({ name }: { name: string }) => name),
    ['admin']
  );
  const tagged = all.items.find(({ id }: { id: string }) => id === 'tagged');
  assert.equal(tagged.source, 'newsletter');
  assert.equal(tagged.utmSource, 'newsletter');
  assert.equal(tagged.utmMedium, 'email');
  assert.equal(tagged.utmCampaign, 'winter');
  assert.equal(tagged.referrer, 'https://referral.test/article');
  assert.deepEqual(
    tagged.roles.map(({ name }: { name: string }) => name),
    ['admin']
  );
  assert.equal(
    all.items.find(({ id }: { id: string }) => id === 'direct').source,
    ''
  );
  assert.deepEqual(
    ids(await admin('users_list', { source: 'referral.test' })),
    ['referred', 'referred-again']
  );
  assert.deepEqual(ids(await admin('users_list', { source: '' })), ['direct']);
  assert.deepEqual(ids(await admin('users_list', { utm_source: '' })), [
    'direct',
    'referred',
  ]);
  assert.deepEqual(ids(await admin('users_list', { role: '__regular__' })), [
    'direct',
    'referred',
    'referred-again',
  ]);
  assert.deepEqual(ids(await admin('users_list', { role: 'admin' })), [
    'tagged',
  ]);
  assert.deepEqual(ids(await admin('users_list', { role: 'disabled' })), []);
  assert.deepEqual(
    ids(await admin('users_list', { source: 'referral.test', role: 'admin' })),
    []
  );
  const referred = await admin('users_get', { id: 'referred' });
  assert.deepEqual(referred.roles, []);
  assert.equal(referred.user.source, 'referral.test');
});

test('users-sources groups by the same value as funnel attribution', async () => {
  const sources = await admin('users_sources');
  assert.deepEqual(
    Object.fromEntries(
      sources.map(({ value, count }: { value: string; count: number }) => [
        value,
        count,
      ])
    ),
    { '': 1, newsletter: 1, 'referral.test': 2 }
  );
});

test('order lists, task lists and rejections distinguish registered and guest owners', async () => {
  for (const operation of [
    'orders_list',
    'subscriptions_list',
    'tickets_list',
    'tasks_list',
    'tasks_rejections',
  ]) {
    const guests = await admin(operation, { userType: 'guest' });
    assert.equal(guests.total, 1, operation);
    assert.equal(guests.items[0].userId, 'guest-owner', operation);
    assert.equal(guests.items[0].userType, 'guest', operation);
    assert.equal(guests.items[0].guestEmail, guestEmail, operation);
    const registered = await admin(operation, { userType: 'user' });
    assert.equal(registered.total, 1, operation);
    assert.equal(registered.items[0].userId, 'tagged', operation);
    assert.equal(registered.items[0].userType, 'user', operation);
    assert.equal(registered.items[0].guestEmail, null, operation);
    const searchKey = operation === 'tickets_list' ? 'keyword' : 'search';
    const matchingEmail = await admin(operation, { [searchKey]: guestEmail });
    assert.equal(matchingEmail.total, 1, operation);
    assert.equal(matchingEmail.items[0].userType, 'guest', operation);
  }
  const tasks = await admin('tasks_list', { userType: 'guest' });
  assert.equal(tasks.items[0].email, guestEmail);
  const limited = await admin('tasks_list', { userType: 'guest' }, [
    'admin.tasks.read',
  ]);
  assert.equal(limited.items[0].userType, 'guest');
  assert.equal(limited.items[0].email, undefined);
  assert.equal(limited.items[0].guestEmail, undefined);
  assert.equal(
    (await admin('tasks_list', { search: guestEmail }, ['admin.tasks.read']))
      .total,
    0
  );
});

test('order reads hide identity and return independent edit and refund grants', async () => {
  const reader = ['admin.payments.read'];
  const listing = await admin('orders_list', { userType: 'guest' }, reader);
  assert.equal(listing.items[0].userType, 'guest');
  for (const field of [
    'guestEmail',
    'userEmail',
    'userAccountEmail',
    'userName',
    'userImage',
  ])
    assert.equal(Object.hasOwn(listing.items[0], field), false);
  assert.equal(listing.canEdit, false);
  assert.equal(listing.canRefund, false);
  assert.equal(
    (await admin('orders_list', { search: guestEmail }, reader)).total,
    0
  );

  const wildcard = await admin('orders_list', {}, ['admin.*']);
  assert.equal(wildcard.canEdit, true);
  assert.equal(wildcard.canRefund, false);
  const refunds = await admin('orders_list', {}, [
    ...reader,
    'admin.payments.refund',
  ]);
  assert.equal(refunds.canEdit, false);
  assert.equal(refunds.canRefund, true);
});

test('order updates accept clearing metadata and require the write grant', async () => {
  const operation = findOperation('orders_update');
  const patch = {
    orderNo: 'order-tagged',
    productName: null,
    description: null,
  };
  await assert.rejects(
    () =>
      executeAdmin(operation, patch, {
        userId: 'tagged',
        permissions: ['admin.payments.read'],
      }),
    { status: 403 }
  );
  await admin('orders_update', patch, ['admin.payments.write']);
  const { items } = await admin('orders_list', { search: 'order-tagged' });
  assert.equal(items[0].productName, null);
  assert.equal(items[0].description, null);
});

test('guest identity is available in user, ticket and task details', async () => {
  const { user } = await admin('users_get', { id: 'guest-owner' });
  assert.equal(user.type, 'guest');
  assert.equal(user.userType, 'guest');
  assert.equal(user.guestEmail, guestEmail);
  const { ticket } = await admin('tickets_get', { id: 'ticket-guest-owner' });
  assert.equal(ticket.userType, 'guest');
  assert.equal(ticket.guestEmail, guestEmail);
  const task = await admin('tasks_get', { id: 'ai-guest-owner' });
  assert.equal(task.userType, 'guest');
  assert.equal(task.guestEmail, guestEmail);
  assert.equal(task.email, guestEmail);

  const limited = await admin('tasks_get', { id: 'ai-guest-owner' }, [
    'admin.tasks.read',
  ]);
  assert.equal(limited.userType, 'guest');
  assert.equal(limited.guestEmail, undefined);
  assert.equal(limited.email, undefined);
});

test('user list, totals and timeline respect separate read grants and revocation', async () => {
  const id = 'tagged';
  await db().insert(schema.credit).values({
    id: 'refund-no-link',
    userId: id,
    transactionNo: 'refund_secret-refund-order',
    transactionType: 'consume',
    transactionScene: 'refund',
    description: 'Refund secret-refund-order',
    credits: -5,
    status: 'active',
  });
  const read = 'admin.users.read';
  for (const extra of [
    [
      'admin.payments.read',
      'admin.credits.read',
      'admin.subscriptions.read',
      'admin.tickets.read',
    ],
    ['admin.payments.read'],
    ['admin.credits.read'],
    ['admin.subscriptions.read'],
    ['admin.tickets.read'],
    ['admin.tasks.read'],
    [],
  ]) {
    const permissions = [read, ...extra];
    const list = await admin('users_list', { search: id }, permissions);
    const { stats } = await admin('users_get', { id }, permissions);
    const { items } = await admin(
      'users_timeline',
      { userId: id },
      permissions
    );
    const has = (key: string) => extra.includes('admin.' + key + '.read');
    assert.equal('credits' in list.items[0], has('credits'));
    assert.equal('creditBalance' in stats, has('credits'));
    assert.equal('orderCount' in stats, has('payments'));
    assert.equal('paidAmounts' in stats, has('payments'));
    if (has('payments')) assert.equal(stats.orderCount, 1);
    if (!extra.length) assert.deepEqual(stats, {});
    const grant = items.find(
      (event: { kind: string }) => event.kind === 'credits_granted'
    );
    assert.equal(!!grant, has('credits'));
    if (has('credits')) {
      assert.equal(stats.creditBalance, 45);
      assert.equal(list.items[0].credits, 45);
      assert.equal('orderNo' in grant.detail, has('payments'));
    }
    const kinds = items.map((item: { kind: string }) => item.kind);
    assert(kinds.includes('signup'));
    assert.equal(kinds.includes('order_created'), has('payments'));
    assert.equal(kinds.includes('subscription_started'), has('subscriptions'));
    assert.equal(kinds.includes('ticket_opened'), has('tickets'));
    assert.equal(kinds.includes('task_created'), has('tasks'));
    if (has('credits') && !has('payments')) {
      assert.equal('ref' in grant, false);
      assert.doesNotMatch(JSON.stringify(items), /secret-refund-order/);
    }
  }
});

test('user totals use settled amounts per currency with a fallback for earlier payments', async () => {
  const id = 'direct';
  const paid = [
    {
      amount: 200,
      currency: 'USD',
      paymentAmount: 235,
      paymentCurrency: ' usd ',
    },
    {
      amount: 300,
      currency: 'USD',
      paymentAmount: null,
      paymentCurrency: null,
    },
    {
      amount: 500,
      currency: 'USD',
      paymentAmount: 460,
      paymentCurrency: 'EUR',
    },
  ];
  await db()
    .insert(schema.order)
    .values(
      paid.map((money, index) => ({
        ...money,
        id: 'settled-' + index,
        orderNo: 'paid-' + index,
        status: 'paid',
        userId: id,
        paymentProvider: 'fixture',
        checkoutInfo: '{}',
        paidAt: new Date(),
      }))
    );
  const read = ['admin.users.read'];
  const { stats } = await admin('users_get', { id }, [
    ...read,
    'admin.payments.read',
  ]);
  assert.equal(stats.paidOrderCount, 3);
  assert.deepEqual(
    Object.fromEntries(
      stats.paidAmounts.map(
        ({ currency, amount }: { currency: string; amount: number }) => [
          currency,
          amount,
        ]
      )
    ),
    { USD: 535, EUR: 460 }
  );
  assert.deepEqual((await admin('users_get', { id }, read)).stats, {});
});
