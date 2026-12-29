import { z } from 'zod';

import { riskEventFilters, riskSimulation, riskWrite } from './activity-admin';
import {
  activityEnable,
  activityPolicyCommand,
  activityPreflight,
  activitySave,
  signupProposal,
  signupSave,
} from './activity-operations-v2';
import { activityTypeCommandSchema } from './activity-types';
import { isEventPath } from './crawler-report';
import { geoBot, geoPlatforms, geoPurposes } from './geo';
import { edgeAgents } from './geo-edge';
import { campaignSchema, guestDraftRef, policySchema } from './guest-policy';
import { packCommandSchema } from './pack-promo';
import { isPaymentLandingPath } from './payment-attribution';
import { rewardConfig, rewardEdit, rewardRef } from './rewards';
import { onboardingUpdate, opsRevision } from './site-ops';
import { normalizeTrafficPathGroup } from './traffic-classifier';
import {
  growthGranularities,
  growthGranularity,
  growthRanges,
} from './traffic-growth';
import { rollingRanges, trafficRanges } from './traffic-types';

// The shared contract for REST, MCP, documentation, and permission discovery.
const id = z.string().min(1).max(191);
const short = z.string().max(500);
const text = z.string().max(100_000);
const page = {
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
};
const search = { ...page, search: short.optional() };
const taskTime = z.coerce.number().int().min(0).max(8640000000000000);
const taskDateRange = { from: taskTime.optional(), until: taskTime.optional() };
const postStatus = z.enum(['draft', 'pending', 'published', 'archived']);
const ticketStatus = z.enum(['open', 'replied', 'closed']);
const adminUserType = z.enum(['user', 'guest']);
// No 'draft': unpaid drafts never show up in admin lists.
const guestPostStatus = z.enum([
  'submitted',
  'changes_requested',
  'published',
  'rejected',
  'unpublished',
]);
const postFields = {
  slug: z.string().min(1).max(191),
  title: z.string().min(1).max(500),
  description: text.optional(),
  image: short.optional(),
  content: z.string().max(1_000_000).optional(),
  categories: short.optional(),
  authorName: short.optional(),
  status: postStatus.optional(),
};
const categoryFields = { slug: id, title: id, description: text.optional() };
const roleFields = { name: id, title: id, description: text.optional() };
const permissionFields = { code: id, resource: id, action: id, title: id };
const strings = z.record(z.string().min(1).max(191), text);
const empty = z.object({}).strict();
const funnelDimensions = [
  'source',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'referrer',
  'country',
] as const;
const funnelDimension = z.enum(funnelDimensions);
const trafficRange = z.enum(trafficRanges).optional();
const growthRange = z.enum(growthRanges).optional();
const growthGranularityInput = z.enum(growthGranularities).optional();
const growthBucketInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:00:00\.000Z)?$/)
  .optional();
const trafficClass = z.enum([
  'human_engaged',
  'human_passive',
  'bot_search',
  'bot_ai',
  'bot_preview',
  'bot_automated',
  'suspected_bot',
]);
const crawlerAsOf = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => Date.parse(value) <= Date.now(),
    'asOf must not be in the future'
  )
  .optional();
const crawlerFilters = {
  family: z
    .string()
    .regex(/^[a-z0-9_-]{1,64}$/)
    .optional(),
  group: z
    .string()
    .max(128)
    .regex(/^\/(?:[a-z0-9-]+(?:\.[a-z]+)?(?:\/[a-z0-9-]+)*)?$/)
    .refine(
      (value) =>
        value !== '/auth' &&
        value !== '/account' &&
        normalizeTrafficPathGroup(value) === value,
      'Expected a supported traffic path group'
    )
    .optional(),
  status: z.enum(['2xx', '3xx', '4xx', '5xx']).optional(),
  asOf: crawlerAsOf,
};
const eventGroup = z
  .string()
  .max(128)
  .refine(isEventPath, 'Expected a supported event path or group')
  .optional();
const noCrawlerFilters = (input: {
  asOf?: string;
  family?: string;
  group?: string;
  status?: string;
}) =>
  input.family === undefined &&
  input.group === undefined &&
  input.status === undefined &&
  input.asOf === undefined;
const remove = z.object({ id }).strict();

export interface AdminOperation {
  name: string;
  description: string;
  permission: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  schema: z.ZodType;
  readOnly: boolean;
}
function op(
  name: string,
  description: string,
  permission: string,
  method: AdminOperation['method'],
  path: string,
  schema: z.ZodType
): AdminOperation {
  return {
    name,
    description,
    permission: `admin.${permission}`,
    method,
    path: `/api/admin/${path}`,
    schema,
    readOnly: method === 'GET',
  };
}

export const adminOperations: AdminOperation[] = [
  op(
    'ops_read',
    'View site health and submission receipts',
    'ops.read',
    'GET',
    'ops/read',
    empty
  ),
  op(
    'ops_configure',
    'Set the automatic inspection schedule',
    'ops.configure',
    'POST',
    'ops/configure',
    opsRevision.extend({ automatic: z.boolean() })
  ),
  op(
    'ops_verify',
    'Check site configuration',
    'ops.verify',
    'POST',
    'ops/verify',
    opsRevision
  ),
  op(
    'ops_run',
    'Run a site inspection',
    'ops.run',
    'POST',
    'ops/run',
    opsRevision
  ),
  op(
    'ops_submit',
    'Submit changed pages and sitemaps',
    'ops.submit',
    'POST',
    'ops/submit',
    opsRevision
  ),
  op(
    'ops_retry',
    'Resume the delivery queue',
    'ops.retry',
    'POST',
    'ops/retry',
    opsRevision
  ),
  op(
    'ops_cancel',
    'Pause the delivery queue',
    'ops.cancel',
    'POST',
    'ops/cancel',
    opsRevision
  ),
  op(
    'ops_onboarding_read',
    'View launch checklist',
    'ops.onboarding.read',
    'GET',
    'ops/onboarding',
    empty
  ),
  op(
    'ops_onboarding_write',
    'Update launch checklist',
    'ops.onboarding.write',
    'POST',
    'ops/onboarding',
    onboardingUpdate
  ),

  op(
    'activities_signup_read',
    'Read the single registration bonus and its revision.',
    'settings.read',
    'GET',
    'activities-v2/signup',
    empty
  ),
  {
    ...op(
      'activities_signup_preflight',
      'Read before and after registration bonus settings without writing.',
      'settings.read',
      'POST',
      'activities-v2/signup/preflight',
      signupProposal
    ),
    readOnly: true,
  },
  op(
    'activities_signup_save',
    'Save the confirmed singleton registration bonus using its current revision.',
    'settings.write',
    'POST',
    'activities-v2/signup',
    signupSave
  ),
  {
    ...op(
      'activities_v2_preflight',
      'Inspect activity eligibility, scope and budget using a structured proposal or synthetic participation.',
      'activities.read',
      'POST',
      'activities-v2/preflight',
      activityPreflight
    ),
    readOnly: true,
  },
  op(
    'activities_v2_save',
    'Save a structurally valid activity draft with its policy. Requires the activity engine write permission.',
    'activities.write',
    'POST',
    'activities-v2',
    activitySave
  ),
  op(
    'activities_v2_enable',
    'Enable an activity after checking the latest preflight confirmation and publishing permission.',
    'activities.write',
    'POST',
    'activities-v2/enable',
    activityEnable
  ),
  op(
    'activity_policy_write',
    'Save or delete a named reusable policy using its current registry revision.',
    'activity-risk.write',
    'POST',
    'activity-risk/policies',
    activityPolicyCommand
  ),
  op(
    'analytics_traffic_google_search_summary',
    'Read the cached Google Search Console page summary.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/google/search-summary',
    empty
  ),
  op(
    'analytics_traffic_google_search',
    'Read cached Search Console performance and indexing for a page.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/google/search',
    z.strictObject({ group: z.string().min(1).max(500) })
  ),
  op(
    'analytics_traffic_google_ga4',
    'Read cached GA4 session sources and landing pages.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/google/ga4',
    z.strictObject({
      range: z.enum(rollingRanges).optional(),
      group: z.string().min(1).max(500).optional(),
    })
  ),
  op(
    'analytics_traffic_google_history',
    'Read up to 90 days of cached Search Console or GA4 statistics.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/google/history',
    z.strictObject({ provider: z.enum(['gsc', 'ga4']) })
  ),
  op(
    'pack_promos_read',
    'Read credit pack campaign schedules and budget totals.',
    'promotions.read',
    'GET',
    'pack-promos',
    empty
  ),
  {
    ...op(
      'pack_promos_preflight',
      'Check a proposed credit pack campaign change using the same catalog, budget, revision and schedule as publish.',
      'promotions.read',
      'POST',
      'pack-promos/preflight',
      packCommandSchema
    ),
    readOnly: true,
  },
  op(
    'pack_promos_write',
    'Create, edit, publish, pause, end or delete a credit pack bonus campaign.',
    'promotions.pack.write',
    'POST',
    'pack-promos',
    packCommandSchema
  ),
  op(
    'activity_types_read',
    'Read the activity engines and types allowed by the actor’s activity permissions.',
    'access',
    'GET',
    'activity-types',
    empty
  ),
  op(
    'activity_types_write',
    'Create, edit, disable or delete a custom activity type using the current revision and engine permissions.',
    'access',
    'POST',
    'activity-types',
    activityTypeCommandSchema
  ),
  op(
    'activity_risk_read',
    'Read the isolated activity abuse policy, applicable activities and masked events.',
    'activity-risk.read',
    'GET',
    'activity-risk',
    empty
  ),
  op(
    'activity_risk_write',
    'Save the activity abuse policy with its current revision.',
    'activity-risk.write',
    'PUT',
    'activity-risk',
    riskWrite
  ),
  op(
    'activity_risk_events',
    'Read filtered masked risk events by activity, UTC time window, signal and outcome.',
    'activity-risk.read',
    'GET',
    'activity-risk/events',
    riskEventFilters
  ),
  op(
    'activity_risk_simulate',
    'Simulate the next request using synthetic counters; never writes or verifies a challenge.',
    'activity-risk.read',
    'GET',
    'activity-risk/simulate',
    riskSimulation
  ),
  op(
    'rewards_delete',
    'Delete an unused draft credit reward campaign.',
    'rewards.end',
    'POST',
    'rewards/delete',
    rewardRef
  ),
  op(
    'guest_campaign_delete',
    'Delete an unused, unlinked draft visitor campaign.',
    'promotions.write',
    'DELETE',
    'guest',
    guestDraftRef
  ),
  op(
    'rewards_read',
    'Read credit reward campaigns.',
    'rewards.read',
    'GET',
    'rewards',
    z.object({ ...page, campaign: z.uuid().optional() }).strict()
  ),
  op(
    'rewards_create',
    'Create credit reward campaigns.',
    'rewards.create',
    'POST',
    'rewards',
    z.object({ config: rewardConfig }).strict()
  ),
  op(
    'rewards_update',
    'Update credit reward campaigns.',
    'rewards.update',
    'PUT',
    'rewards',
    rewardEdit
  ),
  op(
    'rewards_publish',
    'Publish credit reward campaigns.',
    'rewards.publish',
    'POST',
    'rewards/publish',
    rewardRef
  ),
  op(
    'rewards_pause',
    'Pause credit reward campaigns.',
    'rewards.pause',
    'POST',
    'rewards/pause',
    rewardRef
  ),
  op(
    'rewards_end',
    'End credit reward campaigns.',
    'rewards.end',
    'POST',
    'rewards/end',
    rewardRef
  ),

  op(
    'guest_overview',
    'Read visitor, campaign and budget statistics.',
    'guest.read',
    'GET',
    'guest',
    empty
  ),
  op(
    'guest_configure',
    'Update guest access and global cost limits.',
    'guest.configure',
    'POST',
    'guest',
    policySchema.safeExtend({ revision: z.int().nonnegative() })
  ),
  op(
    'guest_campaign',
    'Save a visitor campaign. Amounts in USD cents.',
    'promotions.write',
    'PUT',
    'guest',
    campaignSchema.safeExtend({ id: z.uuid(), revision: z.int().nonnegative() })
  ),
  op(
    'guest_restrict',
    'Restrict free use for a device or network. Zero hours removes the restriction.',
    'risk.restrict',
    'PATCH',
    'guest',
    z
      .object({
        id: z.string().regex(/^(ip:[a-f0-9]{64}|device:[a-f0-9-]{36})$/),
        hours: z.int().min(0).max(720),
      })
      .strict()
  ),
  op(
    'users_list',
    'List registered users with balances. Search matches email or name. Filter by exact utm_source, by combined source (empty string for direct), or by effective role (__regular__ for users without roles).',
    'users.read',
    'GET',
    'users',
    z
      .object({
        ...search,
        utm_source: z.string().max(500).optional(),
        source: z.string().max(500).optional(),
        role: id.optional(),
      })
      .strict()
  ),
  op(
    'users_sources',
    'List the most common combined sign-up sources with user counts for the users_list source filter.',
    'users.read',
    'GET',
    'users/sources',
    empty
  ),
  op(
    'users_get',
    'Read one user: profile, sign-up attribution (UTM, referrer, IP, country), roles, and order/credit totals. Use orders_list/credits_list with userId for the records.',
    'users.read',
    'GET',
    'users/{id}',
    remove
  ),
  op(
    'users_timeline',
    "A user's activity timeline: sign-up (with source), orders created/paid/failed/refunded, subscriptions started/canceled, credit grants and charges, AI tasks created/succeeded/failed, tickets opened. order=asc gives oldest first (the user's journey); default desc is newest first. Page by passing nextCursor back as cursor with the same order.",
    'users.read',
    'GET',
    'users/timeline',
    z
      .object({
        userId: id,
        order: z.enum(['asc', 'desc']).optional(),
        cursor: z.string().max(300).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      })
      .strict()
  ),
  op(
    'users_set_password',
    "Set a user's sign-in password (adds an email/password login if the user only used OAuth) and sign them out everywhere. Admin console only: rejected for API keys. Cannot target a user whose roles exceed the caller's permissions.",
    'passwords.reset',
    'POST',
    'users/password',
    z.object({ userId: id, password: z.string().min(8).max(128) }).strict()
  ),
  op(
    'credits_adjust',
    'Grant or deduct a positive number of credits for a user. Requires a stable idempotency key.',
    'credits.write',
    'POST',
    'users/credits',
    z
      .object({
        userId: id,
        action: z.enum(['grant', 'deduct']),
        credits: z.number().int().positive().max(1_000_000_000),
        description: short.optional(),
      })
      .strict()
  ),
  op(
    'orders_list',
    'List orders and payment metadata. Customer names, emails and images require users.read.',
    'payments.read',
    'GET',
    'orders',
    z
      .object({
        ...search,
        userType: adminUserType.optional(),
        userId: id.optional(),
        status: short.optional(),
        paymentType: short.optional(),
      })
      .strict()
  ),
  op(
    'orders_update',
    'Edit local order metadata/status only. Does not charge, refund, grant credits, or synchronize a payment provider.',
    'payments.write',
    'PATCH',
    'orders',
    z
      .object({
        orderNo: id,
        status: z
          .enum([
            'pending',
            'created',
            'paid',
            'failed',
            'refunding',
            'refunded',
            'deleted',
          ])
          .optional(),
        productId: short.nullish(),
        productName: short.nullish(),
        description: text.nullish(),
      })
      .strict()
  ),
  op(
    'orders_refund',
    "Refund a paid order IN FULL through its payment provider (real money), deduct the credits it granted (default: the order's credits; never below zero), and optionally cancel its subscription immediately. Irreversible.",
    'payments.refund',
    'POST',
    'orders/refund',
    z
      .object({
        orderNo: id,
        reason: short.optional(),
        deductCredits: z.number().int().min(0).max(1_000_000_000).optional(),
        cancelSubscription: z.boolean().optional(),
      })
      .strict()
  ),
  op(
    'analytics_report',
    'Business report for a period, built for scheduled pulls: new users, checkouts, paid orders (new vs renewal), paying and first-time payers, revenue/refunds/net per currency (minor units), checkout→paid and signup→paid rates (0–1, null when no base), subscriptions started/canceled, plus the same metrics for the preceding equal-length period. from/to are ISO timestamps with offset (use the reporting timezone, e.g. from=2026-10-10T00:00:00+08:00&to=2026-10-11T00:00:00+08:00 for one day); default is the last 24 hours; max span 92 days. Agent service accounts are not counted as users. With traffic analytics enabled, view=revenue or view=attribution returns sitewide totals or grouped revenue, and view=daily_payments returns UTC paid-order counts with optional granularity and exact public landing group.',
    'payments.read',
    'GET',
    'analytics/report',
    z
      .strictObject({
        from: z.iso.datetime({ offset: true }).optional(),
        to: z.iso.datetime({ offset: true }).optional(),
        compare: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
        view: z.enum(['attribution', 'revenue', 'daily_payments']).optional(),
        range: growthRange,
        granularity: growthGranularityInput,
        group: z.string().max(128).refine(isPaymentLandingPath).optional(),
      })
      .refine(({ view, range, granularity, group, from, to, compare }) => {
        if (!view)
          return (
            range === undefined &&
            granularity === undefined &&
            group === undefined
          );
        if (from !== undefined || to !== undefined || compare !== undefined)
          return false;
        if (view === 'daily_payments')
          return (
            granularity === undefined ||
            growthGranularity(range ?? '7d', granularity) === granularity
          );
        return (
          range !== '90d' && granularity === undefined && group === undefined
        );
      }, 'Unsupported parameters for this report view')
  ),
  op(
    'analytics_overview',
    'Admin overview KPIs: total and 24h-new users, last-30-day net revenue per currency (renewals included, refunds subtracted, minor units), live subscriptions, open tickets.',
    'payments.read',
    'GET',
    'analytics/overview',
    empty
  ),
  op(
    'analytics_funnel',
    'Signup → checkout → paid conversion (distinct users, renewals excluded) for users who signed up in the window. Filter by source (utm_source or referring host), utm_*, referrer or country (empty string = untagged); groupBy picks the breakdown dimension.',
    'payments.read',
    'GET',
    'analytics/funnel',
    z
      .object({
        range: z.enum(['24h', '7d', '30d']).optional(),
        groupBy: funnelDimension.optional(),
        ...Object.fromEntries(
          funnelDimensions.map((d) => [d, z.string().max(500).optional()])
        ),
      })
      .strict()
  ),
  op(
    'analytics_traffic_overview',
    'Read traffic composition and trends, or view=pages (UTC hours and sources), growth (sparse UTC counts with optional granularity, group and bucket), lifecycle (days=7|14|28|56).',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/overview',
    z
      .object({
        range: growthRange,
        view: z.enum(['pages', 'lifecycle', 'growth']).optional(),
        days: z
          .union([z.enum(['7', '14', '28', '56']), z.literal([7, 14, 28, 56])])
          .optional(),
        group: z.string().max(128).optional(),
        granularity: growthGranularityInput,
        bucket: growthBucketInput,
      })
      .strict()
      .refine(({ view, days, range, group, granularity, bucket }) => {
        if (view === 'growth')
          return (
            days === undefined &&
            (granularity === undefined ||
              growthGranularity(range ?? '7d', granularity) === granularity) &&
            crawlerFilters.group.safeParse(group).success
          );
        if (
          range === '90d' ||
          granularity !== undefined ||
          bucket !== undefined
        )
          return false;
        if (view === 'lifecycle')
          return group === undefined && range === undefined;
        if (days !== undefined) return false;
        return (
          group === undefined ||
          (view === 'pages' && crawlerFilters.group.safeParse(group).success)
        );
      }, 'Unsupported parameters for this traffic view')
  ),
  op(
    'analytics_traffic_bots',
    'Read crawler summaries, exact-path observations (view=events), traffic timeline observations by hourly path group (view=timeline), GEO analytics (view=geo; range or whole-hour from/to, maximum 90 days), or optional independent 24-hour Cloudflare counts (view=edge with family only).',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/bots',
    z
      .object({
        ...page,
        ...crawlerFilters,
        group: eventGroup,
        range: growthRange,
        view: z.enum(['events', 'timeline', 'geo', 'edge']).optional(),
        platform: z.enum(geoPlatforms).optional(),
        purpose: z.enum(geoPurposes).optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
      })
      .strict()
      .refine((input) => {
        if (input.view === 'edge')
          return (
            Object.keys(input).every(
              (key) => key === 'view' || key === 'family'
            ) &&
            edgeAgents.some((agent) => agent.toLowerCase() === input.family)
          );
        if (input.view === 'timeline')
          return (
            !input.from &&
            !input.to &&
            !input.platform &&
            !input.purpose &&
            input.range !== '90d' &&
            (input.page ?? 1) <= 10000 &&
            crawlerFilters.group.safeParse(input.group).success
          );
        if (input.view !== 'geo')
          return (
            !input.from &&
            !input.to &&
            !input.platform &&
            !input.purpose &&
            input.range !== '90d' &&
            (input.view === 'events' ||
              (noCrawlerFilters(input) &&
                input.page === undefined &&
                input.pageSize === undefined))
          );
        if (
          input.range === 'today' ||
          (input.page ?? 1) > 10000 ||
          (input.family && !geoBot(input.family))
        )
          return false;
        if (!input.from && !input.to) return true;
        if (!input.from || !input.to || input.range) return false;
        const start = Date.parse(input.from),
          end = Date.parse(input.to);
        return (
          start % 3600000 === 0 &&
          end % 3600000 === 0 &&
          end > start &&
          end - start <= 90 * 86400000 &&
          start < Date.now() &&
          end <= Date.now() + 86400000
        );
      }, 'Invalid view, GEO interval or crawler filters')
  ),
  op(
    'analytics_traffic_funnel',
    'Read the human traffic funnel with optional source, country and landing page filters.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/funnel',
    z
      .object({
        range: trafficRange,
        source: short.optional(),
        country: short.optional(),
        pathGroup: short.optional(),
      })
      .strict()
  ),
  op(
    'analytics_traffic_samples',
    'Read paginated traffic classification samples.',
    'analytics.traffic.read',
    'GET',
    'analytics/traffic/samples',
    z
      .object({
        ...search,
        range: trafficRange,
        trafficClass: trafficClass.optional(),
        scope: z.literal('crawlers').optional(),
        ...crawlerFilters,
      })
      .strict()
      // GET discovery reads top-level properties, which a union would hide.
      .refine(
        (input) =>
          input.scope === 'crawlers'
            ? input.search === undefined && input.trafficClass === undefined
            : noCrawlerFilters(input),
        'Crawler filters require scope=crawlers and cannot be mixed with search or trafficClass'
      )
  ),
  op(
    'subscriptions_list',
    'List subscriptions with an optional userType filter.',
    'subscriptions.read',
    'GET',
    'subscriptions',
    z
      .object({
        ...page,
        search: short.optional(),
        status: short.optional(),
        interval: short.optional(),
        userType: adminUserType.optional(),
      })
      .strict()
  ),
  op(
    'logs_list',
    'Read system logs. Administrative writes require admin.logs.audit.read and a browser session.',
    'logs.read',
    'GET',
    'logs',
    z
      .object({
        ...page,
        ...taskDateRange,
        category: z
          .enum(['sync', 'scheduled', 'exception', 'audit', 'other'])
          .optional(),
        level: z.enum(['success', 'warning', 'error', 'pending']).optional(),
        source: id.optional(),
        actor: id.optional(),
        q: z.string().trim().min(1).max(200).optional(),
      })
      .strict()
  ),
  op(
    'tasks_list',
    'List user and guest tasks including anomalies. Use anomaly=any for the subset requiring attention. Dates are UTC milliseconds, until exclusive.',
    'tasks.read',
    'GET',
    'tasks',
    z
      .object({
        ...search,
        userType: adminUserType.optional(),
        ...taskDateRange,
        typeKey: id.optional(),
        category: id.optional(),
        stage: id.optional(),
        anomaly: id.optional(),
        provider: id.optional(),
        model: id.optional(),
        mediaType: id.optional(),
        status: z
          .enum([
            'accepted',
            'pending',
            'processing',
            'waiting',
            'success',
            'failed',
            'canceled',
            'running',
            'stale',
          ])
          .optional(),
      })
      .strict()
  ),
  op(
    'tasks_get',
    'Inspect one task run. A browser session with tasks.content can view private AI content.',
    'tasks.read',
    'GET',
    'tasks/{id}',
    z.object({ id }).strict()
  ),
  op(
    'tasks_rejections',
    'List task requests that were not accepted.',
    'tasks.rejections',
    'GET',
    'tasks/rejections',
    z
      .object({
        ...search,
        userType: adminUserType.optional(),
        ...taskDateRange,
        typeKey: id.optional(),
        stage: id.optional(),
        reason: id.optional(),
      })
      .strict()
  ),
  op(
    'tasks_logs',
    'Read one task run’s redacted diagnostic events.',
    'tasks.logs',
    'GET',
    'tasks/{id}/logs',
    z.object({ ...page, id }).strict()
  ),
  op(
    'credits_list',
    'List credit transactions by scene, identity type, or status. The default status is active; status=all includes expired and deleted records.',
    'credits.read',
    'GET',
    'credits',
    z
      .object({
        ...search,
        userId: id.optional(),
        status: short.optional(),
        transactionType: z.enum(['grant', 'consume']).optional(),
        scene: short.optional(),
        userType: z.enum(['user', 'guest']).optional(),
      })
      .strict()
  ),
  op(
    'categories_list',
    'List categories; all=true returns the complete category dropdown list.',
    'categories.read',
    'GET',
    'categories',
    z
      .object({
        ...search,
        all: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
      })
      .strict()
  ),
  op(
    'categories_create',
    'Create a category.',
    'categories.write',
    'POST',
    'categories',
    z.object(categoryFields).strict()
  ),
  op(
    'categories_update',
    'Update category fields.',
    'categories.write',
    'PUT',
    'categories',
    z
      .object(categoryFields)
      .partial()
      .extend({
        id,
        status: z.enum(['published', 'draft', 'archived']).optional(),
      })
      .strict()
  ),
  op(
    'categories_delete',
    'Soft-delete a category.',
    'categories.delete',
    'DELETE',
    'categories',
    remove
  ),
  op(
    'posts_list',
    'List database posts, or supply id to retrieve one post with its content. Bundled MDX posts are maintained in source files.',
    'posts.read',
    'GET',
    'posts',
    z
      .object({ ...search, id: id.optional(), status: postStatus.optional() })
      .strict()
  ),
  op(
    'posts_create',
    'Create a database post. Use status=draft unless publication is authorized and the public blog is enabled.',
    'posts.write',
    'POST',
    'posts',
    z.object(postFields).strict()
  ),
  op(
    'posts_update',
    'Update a database post. Only sites with a public blog accept status=published. For a private draft omit status or use draft.',
    'posts.write',
    'PUT',
    'posts',
    z.object(postFields).partial().extend({ id }).strict()
  ),
  op(
    'posts_delete',
    'Archive a database post.',
    'posts.delete',
    'DELETE',
    'posts',
    remove
  ),
  op(
    'invite_codes_list',
    'List invite codes and their usage.',
    'invite_codes.read',
    'GET',
    'invite-codes',
    z
      .object({ ...search, status: z.enum(['available', 'used']).optional() })
      .strict()
  ),
  op(
    'invite_codes_create',
    'Create one invite code or a batch of up to 100 codes.',
    'invite_codes.write',
    'POST',
    'invite-codes',
    z
      .object({
        code: id.optional(),
        count: z.number().int().min(1).max(100).optional(),
        maxUses: z.number().int().positive().max(1_000_000).optional(),
        trialDays: z.number().int().min(0).max(3650).optional(),
        note: short.optional(),
        expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
      })
      .strict()
  ),
  op(
    'invite_codes_delete',
    'Delete an invite code.',
    'invite_codes.delete',
    'DELETE',
    'invite-codes',
    remove
  ),
  op(
    'permissions_list',
    'List permission definitions.',
    'permissions.read',
    'GET',
    'permissions',
    z.object(search).strict()
  ),
  op(
    'permissions_create',
    'Create a permission definition.',
    'permissions.write',
    'POST',
    'permissions',
    z.object(permissionFields).strict()
  ),
  op(
    'permissions_update',
    'Update a permission definition. Changes affect roles using it.',
    'permissions.write',
    'PUT',
    'permissions',
    z
      .object(permissionFields)
      .partial()
      .extend({ id, description: text.optional() })
      .strict()
  ),
  op(
    'permissions_delete',
    'Delete a permission definition.',
    'permissions.delete',
    'DELETE',
    'permissions',
    remove
  ),
  op(
    'roles_list',
    'List active roles, or supply userId to inspect assigned roles.',
    'roles.read',
    'GET',
    'roles',
    z.object({ ...search, userId: id.optional() }).strict()
  ),
  op(
    'roles_create',
    'Create a role.',
    'roles.write',
    'POST',
    'roles',
    z.object(roleFields).strict()
  ),
  op(
    'roles_update',
    'Update role metadata.',
    'roles.write',
    'PUT',
    'roles',
    z.object(roleFields).partial().extend({ id }).strict()
  ),
  op(
    'roles_delete',
    'Disable a role and its effective permissions.',
    'roles.delete',
    'DELETE',
    'roles',
    remove
  ),
  op(
    'roles_assign',
    'Assign a role to a user; this can increase their privileges.',
    'roles.write',
    'POST',
    'roles/assign',
    z.object({ userId: id, roleId: id }).strict()
  ),
  op(
    'roles_unassign',
    'Remove a role from a user.',
    'roles.write',
    'DELETE',
    'roles/assign',
    z.object({ userId: id, roleId: id }).strict()
  ),
  op(
    'roles_permissions_get',
    'Read the permission IDs assigned to a role.',
    'roles.read',
    'GET',
    'roles/permissions',
    z.object({ roleId: id }).strict()
  ),
  op(
    'roles_permissions_update',
    'Replace ALL permissions of a role. An empty list removes every permission.',
    'roles.write',
    'PUT',
    'roles/permissions',
    z.object({ roleId: id, permissionIds: z.array(id).max(1000) }).strict()
  ),
  op(
    'tickets_list',
    'List support tickets with optional keyword, status, and userType filters.',
    'tickets.read',
    'GET',
    'tickets',
    z
      .object({
        ...page,
        keyword: short.optional(),
        status: ticketStatus.optional(),
        userType: adminUserType.optional(),
      })
      .strict()
  ),
  op(
    'tickets_get',
    'Read a ticket, its user, and message history.',
    'tickets.read',
    'GET',
    'tickets/{id}',
    remove
  ),
  op(
    'tickets_reply',
    'Send an administrator reply to a user and mark the ticket replied.',
    'tickets.write',
    'POST',
    'tickets/{id}',
    z
      .object({
        id,
        content: z.string().trim().min(1).max(5000),
        attachments: z.array(z.string().max(2048)).max(9).optional(),
      })
      .strict()
  ),
  op(
    'tickets_update',
    'Close, reopen, or mark a ticket replied.',
    'tickets.write',
    'PATCH',
    'tickets/{id}',
    z.object({ id, status: ticketStatus }).strict()
  ),
  op(
    'guest_posts_list',
    'List guest post submissions (articles outside authors paid to publish) with optional status/keyword filters. status=submitted is the review queue (paid, awaiting a decision).',
    'guest-posts.read',
    'GET',
    'guest-posts',
    z.object({ ...search, status: guestPostStatus.optional() }).strict()
  ),
  op(
    'guest_posts_get',
    'Read a guest post submission with its article, package and author.',
    'guest-posts.read',
    'GET',
    'guest-posts/{id}',
    remove
  ),
  op(
    'guest_posts_review',
    'Review a paid guest post awaiting a decision: approve (publishes it now) or request_changes (the author edits and resubmits without paying again; note required). To reject, use guest_posts_reject.',
    'guest-posts.review',
    'POST',
    'guest-posts/{id}',
    z
      .object({
        id,
        action: z.enum(['approve', 'request_changes']),
        note: z.string().max(2000).optional(),
      })
      .strict()
  ),
  op(
    'guest_posts_reject',
    'Reject a paid guest post and refund its order in full (real money). Note to the author required.',
    'guest-posts.reject',
    'POST',
    'guest-posts/{id}/reject',
    z.object({ id, note: z.string().trim().min(1).max(2000) }).strict()
  ),
  op(
    'guest_posts_update',
    "Edit a guest post's article (title, URL slug, summary, cover, markdown). Edits a published one live; changing a published slug breaks its old URL. The package's link cap still applies.",
    'guest-posts.review',
    'PUT',
    'guest-posts/{id}',
    z
      .object({
        id,
        title: z.string().min(1).max(200),
        slug: z.string().max(80).optional(),
        description: z.string().max(500).optional(),
        image: z.string().max(2048).optional(),
        content: z.string().max(50_000),
      })
      .strict()
  ),
  op(
    'guest_posts_unpublish',
    'Take a published guest post down. It stays paid; refund the order separately if owed.',
    'guest-posts.review',
    'PATCH',
    'guest-posts/{id}',
    z.object({ id, note: z.string().max(2000).optional() }).strict()
  ),
  op(
    'guest_posts_restore',
    'Bring back an unpublished guest post whose order is still paid: republish (live again) or request_changes (the author edits and resubmits without paying; note required). Refunded ones cannot be restored.',
    'guest-posts.review',
    'POST',
    'guest-posts/{id}/restore',
    z
      .object({
        id,
        action: z.enum(['republish', 'request_changes']),
        note: z.string().max(2000).optional(),
      })
      .strict()
  ),
  op(
    'settings_get',
    'Read system settings. Secrets are masked and protected keys are excluded.',
    'settings.read',
    'GET',
    'config',
    empty
  ),
  op(
    'settings_update',
    'Update named system settings. Omitted keys are unchanged; masked secret placeholders are preserved.',
    'settings.write',
    'POST',
    'config',
    strings
  ),
  op(
    'custom_settings_get',
    'Read custom settings with secret-like values masked.',
    'settings.read',
    'GET',
    'config/custom',
    empty
  ),
  op(
    'custom_settings_replace',
    'Replace ALL custom settings. Omitted custom keys are deleted; read the current set first.',
    'settings.write',
    'POST',
    'config/custom',
    z
      .object({
        configs: z
          .array(z.object({ key: z.string().max(191), value: text }).strict())
          .max(500),
      })
      .strict()
  ),
  op(
    'settings_test',
    'Test a provider configuration; may send a real email or bot notification. Only call when that test is requested.',
    'settings.write',
    'POST',
    'settings/test',
    z
      .object({
        group: id,
        inputs: strings.optional(),
        configs: strings.optional(),
      })
      .strict()
  ),
];

export const adminScopes = [
  ...new Set([
    ...adminOperations.map((operation) => operation.permission),
    'admin.logs.audit.read',
    'admin.promotions.publish',
    'admin.promotions.pack.publish',
  ]),
].sort();
export const envelopeSchema = {
  type: 'object',
  properties: {
    code: { type: 'integer' },
    message: { type: 'string' },
    data: {},
  },
  required: ['code', 'message'],
} as const;
export function operationDescriptor(operation: AdminOperation) {
  const { schema, ...metadata } = operation;
  return {
    ...metadata,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    outputSchema: envelopeSchema,
    requiresIdempotencyKey: !operation.readOnly,
  };
}
