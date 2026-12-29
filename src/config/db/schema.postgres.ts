/**
 * PostgreSQL schema definitions.
 *
 * This is the PostgreSQL dialect of the database schema.
 * To use: set DATABASE_PROVIDER=postgres in .env.local,
 * then copy this file's content into schema.ts.
 */

import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const table = pgTable;

// ─── Auth ────────────────────────────────────────────────────────────────────

export const user = table(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    utmSource: text('utm_source').notNull().default(''),
    ip: text('ip').notNull().default(''),
    locale: text('locale').notNull().default(''),
    utmCampaign: text('utm_campaign').notNull().default(''),
    utmTerm: text('utm_term').notNull().default(''),
    utmMedium: text('utm_medium').notNull().default(''),
    utmContent: text('utm_content').notNull().default(''),
    referrer: text('referrer').notNull().default(''),
    country: text('country').notNull().default(''),
    // 'user' = a person; 'api' = an agent/service account (no login, keys only).
    type: text('type').notNull().default('user'),
  },
  (table) => [
    index('idx_user_name').on(table.name),
    index('idx_user_created_at').on(table.createdAt),
  ]
);

export const session = table(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [
    index('idx_session_user_expires').on(table.userId, table.expiresAt),
  ]
);

export const account = table(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index('idx_account_user_id').on(table.userId),
    index('idx_account_provider_account').on(table.providerId, table.accountId),
  ]
);

export const verification = table(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)]
);

// ─── Content ─────────────────────────────────────────────────────────────────

export const config = table('config', {
  name: text('name').unique().notNull(),
  value: text('value'),
});

export const taxonomy = table(
  'taxonomy',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    parentId: text('parent_id'),
    slug: text('slug').unique().notNull(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    image: text('image'),
    icon: text('icon'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    sort: integer('sort').default(0).notNull(),
  },
  (table) => [index('idx_taxonomy_type_status').on(table.type, table.status)]
);

export const post = table(
  'post',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    parentId: text('parent_id'),
    slug: text('slug').unique().notNull(),
    type: text('type').notNull(),
    title: text('title'),
    description: text('description'),
    image: text('image'),
    content: text('content'),
    categories: text('categories'),
    tags: text('tags'),
    authorName: text('author_name'),
    authorImage: text('author_image'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    sort: integer('sort').default(0).notNull(),
  },
  (table) => [index('idx_post_type_status').on(table.type, table.status)]
);

// ─── Business ────────────────────────────────────────────────────────────────

export const order = table(
  'order',
  {
    id: text('id').primaryKey(),
    orderNo: text('order_no').unique().notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    userEmail: text('user_email'),
    status: text('status').notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    productId: text('product_id'),
    paymentType: text('payment_type'),
    paymentInterval: text('payment_interval'),
    paymentProvider: text('payment_provider').notNull(),
    paymentSessionId: text('payment_session_id'),
    checkoutInfo: text('checkout_info').notNull(),
    checkoutResult: text('checkout_result'),
    paymentResult: text('payment_result'),
    discountCode: text('discount_code'),
    discountAmount: integer('discount_amount'),
    discountCurrency: text('discount_currency'),
    paymentEmail: text('payment_email'),
    paymentAmount: integer('payment_amount'),
    paymentCurrency: text('payment_currency'),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    description: text('description'),
    productName: text('product_name'),
    subscriptionId: text('subscription_id'),
    subscriptionResult: text('subscription_result'),
    checkoutUrl: text('checkout_url'),
    callbackUrl: text('callback_url'),
    // What the order buys beyond productId, as `<kind>:<id>` (e.g.
    // `guest_post:<id>`). Set at checkout; read back by fulfillment.
    reference: text('reference'),
    creditsAmount: integer('credits_amount'),
    creditsValidDays: integer('credits_valid_days'),
    planName: text('plan_name'),
    paymentProductId: text('payment_product_id'),
    invoiceId: text('invoice_id'),
    invoiceUrl: text('invoice_url'),
    subscriptionNo: text('subscription_no'),
    transactionId: text('transaction_id'),
    paymentUserName: text('payment_user_name'),
    paymentUserId: text('payment_user_id'),
    refundAmount: integer('refund_amount'),
    refundedAt: timestamp('refunded_at'),
    refundResult: text('refund_result'),
  },
  (table) => [
    index('idx_order_user_status_payment_type').on(
      table.userId,
      table.status,
      table.paymentType
    ),
    index('idx_order_transaction_provider').on(
      table.transactionId,
      table.paymentProvider
    ),
    index('idx_order_created_at').on(table.createdAt),
  ]
);

export const subscription = table(
  'subscription',
  {
    id: text('id').primaryKey(),
    subscriptionNo: text('subscription_no').unique().notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    userEmail: text('user_email'),
    status: text('status').notNull(),
    paymentProvider: text('payment_provider').notNull(),
    subscriptionId: text('subscription_id').notNull(),
    subscriptionResult: text('subscription_result'),
    productId: text('product_id'),
    description: text('description'),
    amount: integer('amount'),
    currency: text('currency'),
    interval: text('interval'),
    intervalCount: integer('interval_count'),
    trialPeriodDays: integer('trial_period_days'),
    currentPeriodStart: timestamp('current_period_start'),
    currentPeriodEnd: timestamp('current_period_end'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    planName: text('plan_name'),
    billingUrl: text('billing_url'),
    productName: text('product_name'),
    creditsAmount: integer('credits_amount'),
    creditsValidDays: integer('credits_valid_days'),
    paymentProductId: text('payment_product_id'),
    paymentUserId: text('payment_user_id'),
    canceledAt: timestamp('canceled_at'),
    canceledEndAt: timestamp('canceled_end_at'),
    canceledReason: text('canceled_reason'),
    canceledReasonType: text('canceled_reason_type'),
  },
  (table) => [
    index('idx_subscription_user_status_interval').on(
      table.userId,
      table.status,
      table.interval
    ),
    index('idx_subscription_provider_id').on(
      table.subscriptionId,
      table.paymentProvider
    ),
    index('idx_subscription_created_at').on(table.createdAt),
  ]
);

export const credit = table(
  'credit',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    userEmail: text('user_email'),
    orderNo: text('order_no'),
    subscriptionNo: text('subscription_no'),
    transactionNo: text('transaction_no').unique().notNull(),
    transactionType: text('transaction_type').notNull(),
    transactionScene: text('transaction_scene'),
    credits: integer('credits').notNull(),
    remainingCredits: integer('remaining_credits').notNull().default(0),
    description: text('description'),
    expiresAt: timestamp('expires_at'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    consumedDetail: text('consumed_detail'),
    metadata: text('metadata'),
  },
  (table) => [
    index('idx_credit_consume_fifo').on(
      table.userId,
      table.status,
      table.transactionType,
      table.remainingCredits,
      table.expiresAt
    ),
    index('idx_credit_order_no').on(table.orderNo),
    index('idx_credit_subscription_no').on(table.subscriptionNo),
  ]
);

export const apikey = table(
  'apikey',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    keyHash: text('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    key: text('key'),
    title: text('title').notNull(),
    status: text('status').notNull(),
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    // 'user' = product API key (sk_); 'admin' = admin/agent API key (sa_admin_).
    type: text('type').notNull().default('user'),
    expiresAt: timestamp('expires_at'), // null = never expires
  },
  (table) => [
    index('idx_apikey_user_status').on(table.userId, table.status),
    index('idx_apikey_keyhash_status').on(table.keyHash, table.status),
  ]
);

// ─── RBAC ────────────────────────────────────────────────────────────────────

export const role = table(
  'role',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    title: text('title').notNull(),
    description: text('description'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    sort: integer('sort').default(0).notNull(),
  },
  (table) => [index('idx_role_status').on(table.status)]
);

export const permission = table(
  'permission',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    resource: text('resource').notNull(),
    action: text('action').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index('idx_permission_resource_action').on(table.resource, table.action),
  ]
);

export const rolePermission = table(
  'role_permission',
  {
    id: text('id').primaryKey(),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id, { onDelete: 'cascade' }),
    permissionId: text('permission_id')
      .notNull()
      .references(() => permission.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('idx_role_permission_role_permission').on(
      table.roleId,
      table.permissionId
    ),
  ]
);

export const userRole = table(
  'user_role',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    expiresAt: timestamp('expires_at'),
  },
  (table) => [
    index('idx_user_role_user_expires').on(table.userId, table.expiresAt),
  ]
);

// ─── AI ──────────────────────────────────────────────────────────────────────

export const taskRun = table(
  'task_run',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id').notNull().unique(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    typeKey: text('type_key').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull(),
    stage: text('stage').notNull(),
    progress: integer('progress'),
    provider: text('provider'),
    model: text('model'),
    providerTaskId: text('provider_task_id'),
    businessId: text('business_id'),
    source: text('source'),
    parameters: text('parameters'),
    errorCode: text('error_code'),
    anomaly: text('anomaly'),
    createdAt: timestamp('created_at').notNull(),
    startedAt: timestamp('started_at'),
    updatedAt: timestamp('updated_at').notNull(),
    finishedAt: timestamp('finished_at'),
    deadlineAt: timestamp('deadline_at'),
    version: integer('version').notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (t) => [
    index('idx_task_run_created_at').on(t.createdAt),
    index('idx_task_run_user_id_created_at').on(t.userId, t.createdAt),
    index('idx_task_run_type_key_created_at').on(t.typeKey, t.createdAt),
    index('idx_task_run_status_created_at').on(t.status, t.createdAt),
    index('idx_task_run_stage_created_at').on(t.stage, t.createdAt),
    index('idx_task_run_provider_task_id').on(t.providerTaskId),
  ]
);

export const taskEvent = table(
  'task_event',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => taskRun.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    stage: text('stage').notNull(),
    status: text('status').notNull(),
    detail: text('detail'),
    createdAt: timestamp('created_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [uniqueIndex('idx_task_event_run_id_version').on(t.runId, t.version)]
);

export const taskRequest = table(
  'task_request',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    typeKey: text('type_key').notNull(),
    stage: text('stage').notNull(),
    reason: text('reason').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at').notNull(),
    occurrences: integer('occurrences').notNull().default(1),
  },
  (t) => [
    index('idx_task_request_created_at').on(t.createdAt),
    index('idx_task_request_type_key_created_at').on(t.typeKey, t.createdAt),
    index('idx_task_request_user_id_created_at').on(t.userId, t.createdAt),
  ]
);

export const aiTask = table(
  'ai_task',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mediaType: text('media_type').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    prompt: text('prompt').notNull(),
    options: text('options'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    deletedAt: timestamp('deleted_at'),
    taskId: text('task_id'),
    taskInfo: text('task_info'),
    taskResult: text('task_result'),
    costCredits: integer('cost_credits').notNull().default(0),
    scene: text('scene').notNull().default(''),
    creditId: text('credit_id'),
  },
  (table) => [
    index('idx_ai_task_user_media_type').on(table.userId, table.mediaType),
    index('idx_ai_task_media_type_status').on(table.mediaType, table.status),
  ]
);

export const chat = table(
  'chat',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    model: text('model').notNull(),
    provider: text('provider').notNull(),
    title: text('title').notNull().default(''),
    parts: text('parts').notNull(),
    metadata: text('metadata'),
    content: text('content'),
  },
  (table) => [index('idx_chat_user_status').on(table.userId, table.status)]
);

export const chatMessage = table(
  'chat_message',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chat.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    role: text('role').notNull(),
    parts: text('parts').notNull(),
    metadata: text('metadata'),
    model: text('model').notNull(),
    provider: text('provider').notNull(),
  },
  (table) => [
    index('idx_chat_message_chat_id').on(table.chatId, table.status),
    index('idx_chat_message_user_id').on(table.userId, table.status),
  ]
);

// ─── Types ───────────────────────────────────────────────────────────────────

export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Session = typeof session.$inferSelect;
export type NewSession = typeof session.$inferInsert;
export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;
export type Verification = typeof verification.$inferSelect;
export type Config = typeof config.$inferSelect;
export type Taxonomy = typeof taxonomy.$inferSelect;
export type NewTaxonomy = typeof taxonomy.$inferInsert;
export type Post = typeof post.$inferSelect;
export type NewPost = typeof post.$inferInsert;
export type Order = typeof order.$inferSelect;
export type NewOrder = typeof order.$inferInsert;
export type Subscription = typeof subscription.$inferSelect;
export type NewSubscription = typeof subscription.$inferInsert;
export type Credit = typeof credit.$inferSelect;
export type NewCredit = typeof credit.$inferInsert;
export type Apikey = typeof apikey.$inferSelect;
export type NewApikey = typeof apikey.$inferInsert;
export type Role = typeof role.$inferSelect;
export type NewRole = typeof role.$inferInsert;
export type Permission = typeof permission.$inferSelect;
export type RolePermission = typeof rolePermission.$inferSelect;
export type UserRole = typeof userRole.$inferSelect;
export type AiTask = typeof aiTask.$inferSelect;
export type NewAiTask = typeof aiTask.$inferInsert;
export type Chat = typeof chat.$inferSelect;
export type NewChat = typeof chat.$inferInsert;
export type ChatMessage = typeof chatMessage.$inferSelect;
export type NewChatMessage = typeof chatMessage.$inferInsert;

// ─── Tickets (support) ───────────────────────────────────────────────────────

export const ticket = table(
  'ticket',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    title: text('title').notNull(),
    status: text('status').notNull().default('open'), // open | replied | closed
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('idx_ticket_user').on(t.userId),
    index('idx_ticket_status').on(t.status),
  ]
);

export const ticketMessage = table(
  'ticket_message',
  {
    id: text('id').primaryKey(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => ticket.id),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    role: text('role').notNull().default('user'), // user | admin
    content: text('content').notNull(),
    attachments: text('attachments').notNull().default('[]'), // JSON array of image URLs
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_ticket_message_ticket').on(t.ticketId)]
);

export type Ticket = typeof ticket.$inferSelect;
export type NewTicket = typeof ticket.$inferInsert;
export type TicketMessage = typeof ticketMessage.$inferSelect;
export type NewTicketMessage = typeof ticketMessage.$inferInsert;

// ─── Guest posts ─────────────────────────────────────────────────────────────
// Paid, reviewed articles from outside authors. The article body lives in
// `post` (type 'guest', status 'draft' until approved); this row tracks the
// submission. Flow: draft → (paid) submitted → (changes_requested ↔
// submitted) → published | rejected (refunded); published → unpublished.
// Checkout orders point back here through order.reference.

export const guestPost = table(
  'guest_post',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    postId: text('post_id')
      .notNull()
      .unique()
      .references(() => post.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull(), // guest post package in pricing.ts
    status: text('status').notNull(),
    reviewNote: text('review_note'),
    orderNo: text('order_no'), // the order that paid for it
    submittedAt: timestamp('submitted_at'),
    publishedAt: timestamp('published_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index('idx_guest_post_user').on(t.userId),
    index('idx_guest_post_status').on(t.status),
  ]
);

export type GuestPost = typeof guestPost.$inferSelect;
export type NewGuestPost = typeof guestPost.$inferInsert;

// ─── Custom tables ───────────────────────────────────────────────────────────
// Add your own tables below this line.

// ─── Invite Codes ────────────────────────────────────────────────────────────

export const inviteCode = table(
  'invite_code',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    maxUses: integer('max_uses').notNull().default(1),
    usedCount: integer('used_count').notNull().default(0),
    trialDays: integer('trial_days').notNull().default(15),
    note: text('note').default(''),
    createdBy: text('created_by').references(() => user.id),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('idx_invite_code_code').on(t.code)]
);

export const userInvite = table(
  'user_invite',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    inviteCodeId: text('invite_code_id')
      .notNull()
      .references(() => inviteCode.id),
    activatedAt: timestamp('activated_at').defaultNow().notNull(),
    trialEndsAt: timestamp('trial_ends_at').notNull(),
  },
  (t) => [
    index('idx_user_invite_user').on(t.userId),
    index('idx_user_invite_code').on(t.inviteCodeId),
  ]
);

export type InviteCode = typeof inviteCode.$inferSelect;
export type NewInviteCode = typeof inviteCode.$inferInsert;
export type UserInvite = typeof userInvite.$inferSelect;
export type NewUserInvite = typeof userInvite.$inferInsert;

// Agent administration: durable execution journal. Agents are `user.type = 'api'`
// accounts whose credentials are `apikey.type = 'admin'` rows; tokenId → apikey.id.
export const adminExecution = table(
  'admin_execution',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    tokenId: text('token_id'),
    operation: text('operation').notNull(),
    inputHash: text('input_hash').notNull(),
    targetId: text('target_id'),
    status: text('status').notNull(),
    response: text('response'),
    createdAt: timestamp('created_at').notNull(),
    completedAt: timestamp('completed_at'),
  },
  (t) => [index('idx_admin_execution_created').on(t.createdAt)]
);

export type AdminExecution = typeof adminExecution.$inferSelect;

export const systemLog = table(
  'system_log',
  {
    id: text('id').primaryKey(),
    category: text('category').notNull(),
    level: text('level').notNull(),
    event: text('event').notNull(),
    source: text('source').notNull(),
    actorId: text('actor_id'),
    code: text('code'),
    reference: text('reference'),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [
    index('idx_system_log_created').on(t.createdAt),
    index('idx_system_log_category_created').on(t.category, t.createdAt),
  ]
);

// Product events (paywall hits, plan picks, risk flags …) that no other table
// records. Kinds are registered in src/config/events.ts; written through
// recordEvent() (server) or track() (client, registered kinds only). Shown in
// the admin user timeline next to orders, credits and tasks.
export const userEvent = table(
  'user_event',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    detail: text('detail'),
    source: text('source').notNull(), // server | client
    createdAt: timestamp('created_at').notNull(),
  },
  (t) => [
    index('idx_user_event_user_created').on(t.userId, t.createdAt),
    index('idx_user_event_kind_created').on(t.kind, t.createdAt),
  ]
);

export type UserEvent = typeof userEvent.$inferSelect;
export type NewUserEvent = typeof userEvent.$inferInsert;

// Guest credentials, campaign accounting and risk policy. Times are UTC ISO strings.
export const guestSession = table(
  'guest_session',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    linkedUser: text('linked_user'),
    device: text('device').notNull(),
    expires: text('expires').notNull(),
  },
  (t) => [index('idx_guest_session_owner').on(t.owner)]
);
export const guestIdentity = table(
  'guest_identity',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    created: text('created').notNull(),
  },
  (t) => [index('idx_guest_identity_email').on(t.email)]
);
export const guestVerification = table('guest_verification', {
  id: text('id').primaryKey(),
  digest: text('digest').notNull(),
  expires: text('expires').notNull(),
  attempts: integer('attempts').notNull(),
});
export const promotionCampaign = table('promotion_campaign', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull(),
  data: text('data').notNull(),
});
export const promotionUsage = table('promotion_usage', {
  id: text('id').primaryKey(),
  used: integer('used').notNull(),
});
export const promotionReservation = table(
  'promotion_reservation',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    campaign: text('campaign').notNull(),
    state: text('state').notNull(),
    data: text('data').notNull(),
    created: text('created').notNull(),
    cost: integer('cost').notNull(),
  },
  (t) => [index('idx_promotion_reservation_created').on(t.created)]
);
export const promotionBudget = table('promotion_budget', {
  id: text('id').primaryKey(),
  held: integer('held').notNull(),
  spent: integer('spent').notNull(),
});
export const riskEvent = table(
  'risk_event',
  {
    id: text('id').primaryKey(),
    owner: text('owner').notNull(),
    reason: text('reason').notNull(),
    created: text('created').notNull(),
  },
  (t) => [index('idx_risk_event_created').on(t.created)]
);
export const riskRule = table('risk_rule', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull(),
  data: text('data').notNull(),
});

export const rewardCampaign = table(
  'reward_campaign',
  {
    id: text('id').primaryKey(),
    status: text('status').notNull(),
    revision: integer('revision').notNull(),
    config: text('config').notNull(),
    issued: integer('issued').notNull(),
  },
  (t) => [index('idx_reward_campaign_0').on(t.status)]
);

export const rewardDailyUsage = table(
  'reward_daily_usage',
  {
    id: text('id').primaryKey(),
    campaignId: text('campaign_id').notNull(),
    day: text('day').notNull(),
    issued: integer('issued').notNull(),
    claims: integer('claims').notNull(),
  },
  (t) => [uniqueIndex('idx_reward_daily_usage_0').on(t.campaignId, t.day)]
);

export const rewardClaim = table(
  'reward_claim',
  {
    id: text('id').primaryKey(),
    campaignId: text('campaign_id').notNull(),
    userId: text('user_id').notNull(),
    period: text('period').notNull(),
    amount: integer('amount').notNull(),
    creditId: text('credit_id').notNull(),
    claimedAt: text('claimed_at').notNull(),
    expiresAt: text('expires_at'),
    title: text('title').notNull(),
  },
  (t) => [
    uniqueIndex('idx_reward_claim_0').on(t.campaignId, t.userId, t.period),
    uniqueIndex('idx_reward_claim_1').on(t.creditId),
    index('idx_reward_claim_2').on(t.userId, t.claimedAt),
    index('idx_reward_claim_3').on(t.campaignId, t.claimedAt),
    index('idx_reward_claim_4').on(t.claimedAt),
  ]
);

// ─── Traffic analytics ───────────────────────────────────────────────────────

export const trafficHourlyStat = table(
  'traffic_hourly_stat',
  {
    id: text('id').primaryKey(),
    hourBucket: text('hour_bucket').notNull(),
    pathGroup: text('path_group').notNull(),
    trafficClass: text('traffic_class').notNull(),
    botFamily: text('bot_family').notNull(),
    country: text('country').notNull(),
    sourceHost: text('source_host').notNull(),
    deviceType: text('device_type').notNull(),
    requests: integer('requests').notNull(),
    uniqueVisitors: integer('unique_visitors').notNull(),
    engagedVisitors: integer('engaged_visitors').notNull(),
    status2xx: integer('status_2xx').notNull(),
    status3xx: integer('status_3xx').notNull(),
    status4xx: integer('status_4xx').notNull(),
    status5xx: integer('status_5xx').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_traffic_hourly_dimension').on(
      t.hourBucket,
      t.pathGroup,
      t.trafficClass,
      t.botFamily,
      t.country,
      t.sourceHost,
      t.deviceType
    ),
    index('idx_traffic_hourly_bucket').on(t.hourBucket),
  ]
);

export const trafficVisitLog = table(
  'traffic_visit_log',
  {
    id: text('id').primaryKey(),
    networkHash: text('network_hash').notNull(),
    path: text('path').notNull(),
    pathGroup: text('path_group').notNull(),
    statusCode: integer('status_code').notNull(),
    trafficClass: text('traffic_class').notNull(),
    botFamily: text('bot_family').notNull(),
    score: integer('score').notNull(),
    reasons: text('reasons').notNull(),
    country: text('country').notNull(),
    asn: text('asn').notNull(),
    sourceHost: text('source_host').notNull(),
    utmSource: text('utm_source').notNull(),
    deviceType: text('device_type').notNull(),
    jsVerified: integer('js_verified').notNull(),
    humanEngaged: integer('human_engaged').notNull(),
    dwellBucket: text('dwell_bucket').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('idx_traffic_visit_created').on(t.createdAt),
    index('idx_traffic_visit_network_path').on(
      t.networkHash,
      t.path,
      t.createdAt
    ),
    index('idx_traffic_visit_class').on(t.trafficClass),
  ]
);

export const trafficCrawlerEvent = table(
  'traffic_crawler_event',
  {
    id: uuid('id').primaryKey(),
    observedAt: text('observed_at').notNull(),
    host: text('host').notNull(),
    safePath: text('safe_path').notNull(),
    hasQuery: integer('has_query').notNull(),
    kind: text('kind').notNull(),
    family: text('family').notNull(),
    proof: text('proof').notNull(),
    method: text('method').notNull(),
    statusCode: integer('status_code').notNull(),
    durationMs: integer('duration_ms'),
    isHtml: integer('is_html').notNull(),
  },
  (t) => [
    index('idx_crawler_event_path').on(
      t.host,
      t.safePath,
      t.family,
      t.observedAt,
      t.id
    ),
    index('idx_crawler_event_time').on(t.observedAt, t.id),
  ]
);

export type TrafficHourlyStat = typeof trafficHourlyStat.$inferSelect;
export type NewTrafficHourlyStat = typeof trafficHourlyStat.$inferInsert;
export type TrafficVisitLog = typeof trafficVisitLog.$inferSelect;
export type NewTrafficVisitLog = typeof trafficVisitLog.$inferInsert;

export const trafficGoogleSync = table('traffic_google_sync', {
  provider: text('provider').primaryKey().notNull(),
  hours: integer('hours').notNull(),
  generation: text('generation'),
  leaseId: text('lease_id'),
  leaseUntil: bigint('lease_until', { mode: 'number' }),
  lastAttempt: bigint('last_attempt', { mode: 'number' }),
  lastSuccess: bigint('last_success', { mode: 'number' }),
  state: text('state').notNull(),
  snapshot: text('snapshot'),
});

export const siteOpsState = table('site_ops_state', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull().default(0),
  data: text('data').notNull(),
  leaseId: text('lease_id'),
  leaseUntil: bigint('lease_until', { mode: 'number' }),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
});
export type SiteOpsState = typeof siteOpsState.$inferSelect;
export type NewSiteOpsState = typeof siteOpsState.$inferInsert;
