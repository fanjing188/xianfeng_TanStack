import { toTaskView } from '@/server/ai-tasks/moderation';
import { getPrivateTaskReadUrl } from '@/server/ai-tasks/private-preview';
import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
  sum,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { envConfigs } from '@/config';
import {
  credit,
  guestIdentity,
  aiTask as t,
  taskEvent,
  taskRequest,
  taskRun,
  user,
} from '@/config/db/schema';
import { getTaskType, taskTypes, validProviderTaskId } from '@/config/tasks';
import {
  moderatedTaskFailures,
  reviewFailures,
} from '@/modules/ai-tasks/service';
import { respData, respErr } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';
import { safeTaskFields, taskDetailFields } from '@/lib/task-fields';

import { canOperate } from '../auth';
import type { AdminActor, AdminHandlerContext } from '../types';

const columns = {
  id: t.id,
  userId: t.userId,
  providerTaskId: t.taskId,
  provider: t.provider,
  model: t.model,
  mediaType: t.mediaType,
  status: t.status,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
};

const activeStatuses = ['accepted', 'pending', 'processing', 'waiting'];
const creditRead = (actor: AdminActor) =>
  canOperate(actor, 'admin.credits.read');
const guestLink = and(eq(user.id, guestIdentity.id), eq(user.type, 'guest'));
const userIdentity = (actor: AdminActor) => ({
  userType: user.type,
  ...(canOperate(actor, 'admin.users.read')
    ? {
        email: sql<string | null>`case
          when ${user.type} = 'guest' then ${guestIdentity.email}
          else ${user.email} end`,
        name: user.name,
        guestEmail: guestIdentity.email,
      }
    : {}),
});
function userTypeFilter(params: URLSearchParams) {
  const type = params.get('userType');
  return type ? eq(user.type, type) : undefined;
}
const runAndAiLink = and(
  eq(taskRun.id, t.id),
  eq(taskRun.category, 'ai'),
  eq(taskRun.userId, t.userId)
);
function productTaskFilter(
  column: typeof taskRun.typeKey | typeof taskRequest.typeKey
) {
  const systemTypes = taskTypes
    .filter((type) => type.logCategory)
    .map((type) => type.key);
  return systemTypes.length ? notInArray(column, systemTypes) : undefined;
}

function visibleAi() {
  return and(
    isNull(t.deletedAt),
    isNull(taskRun.deletedAt),
    or(
      isNull(taskRun.id),
      and(
        eq(taskRun.category, 'ai'),
        eq(taskRun.userId, t.userId),
        productTaskFilter(taskRun.typeKey)
      )
    )
  );
}

export async function list({ request, actor }: AdminHandlerContext) {
  const p = new URL(request.url).searchParams;
  const page = Number(p.get('page') ?? 1),
    size = Number(p.get('pageSize') ?? 20);
  const status = p.get('status');
  const search = p.get('search');
  const cutoff = new Date(Date.now() - 30 * 60_000);
  const stale = and(
    inArray(t.status, ['pending', 'processing']),
    lt(t.createdAt, cutoff)
  );
  const email = canOperate(actor, 'admin.users.read');
  const credits = creditRead(actor);
  const where = and(
    visibleAi(),
    userTypeFilter(p),
    status === 'stale' ? stale : status ? eq(t.status, status) : undefined,
    p.has('from')
      ? gte(t.createdAt, new Date(Number(p.get('from'))))
      : undefined,
    p.has('until')
      ? lt(t.createdAt, new Date(Number(p.get('until'))))
      : undefined,
    ...(['provider', 'model', 'mediaType'] as const).map((k) =>
      p.has(k) ? eq(t[k], p.get(k)!) : undefined
    ),
    keywordMatch(search, {
      contains: email ? [user.email, user.name, guestIdentity.email] : [],
      exact: [
        t.id,
        t.userId,
        ...(validProviderTaskId(search?.trim()) ? [t.taskId] : []),
      ],
    })
  );
  const items = await db()
    .select({
      ...columns,
      stale: sql`case when ${stale} then 1 else 0 end`.mapWith(Number),
      ...userIdentity(actor),
      ...(credits ? { costCredits: t.costCredits } : {}),
    })
    .from(t)
    .leftJoin(taskRun, eq(taskRun.id, t.id))
    .leftJoin(user, eq(t.userId, user.id))
    .leftJoin(guestIdentity, guestLink)
    .where(where)
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(size)
    .offset((page - 1) * size);
  const groups = await db()
    .select({
      provider: t.provider,
      model: t.model,
      mediaType: t.mediaType,
      total: count(),
      success: count(sql`case when ${t.status}='success' then 1 end`),
      failed: count(sql`case when ${t.status}='failed' then 1 end`),
      running: count(
        sql`case when ${t.status} in ('pending','processing') then 1 end`
      ),
      stale: count(sql`case when ${stale} then 1 end`),
      ...(credits
        ? { credits: sql`sum(${t.costCredits})`.mapWith(Number) }
        : {}),
    })
    .from(t)
    .leftJoin(taskRun, eq(taskRun.id, t.id))
    .leftJoin(user, eq(t.userId, user.id))
    .leftJoin(guestIdentity, guestLink)
    .where(where)
    .groupBy(t.provider, t.model, t.mediaType)
    .orderBy(desc(count()));
  const totals = {
    total: 0,
    success: 0,
    failed: 0,
    running: 0,
    stale: 0,
  };
  for (const group of groups)
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      totals[key] += group[key];
  return respData({
    items: items.map((item: (typeof items)[number]) => ({
      ...item,
      providerTaskId: validProviderTaskId(item.providerTaskId)
        ? item.providerTaskId
        : null,
      stale: !!item.stale,
    })),
    groups,
    ...totals,
    ...(credits
      ? {
          credits: groups.reduce(
            (total: number, group: { credits: number }) =>
              total + group.credits,
            0
          ),
        }
      : {}),
  });
}

function parse(raw: string | null) {
  try {
    return JSON.parse(raw ?? 'null') as unknown;
  } catch {
    return null;
  }
}
const infoSchema = z.object({
  creditId: z.string().optional(),
  moderation: z
    .object({
      input: z.enum(['allow', 'disabled']).optional(),
      output: z.enum(['allow', 'disabled', ...reviewFailures]).optional(),
      failure: z.enum(moderatedTaskFailures).optional(),
    })
    .optional(),
});
type AiTask = typeof t.$inferSelect;

async function aiDetail(actor: AdminActor, task: AiTask, typeKey: string) {
  const info = infoSchema.safeParse(parse(task.taskInfo)).data;
  const settlement = creditRead(actor)
    ? await creditSettlement(task, task.creditId || info?.creditId)
    : {};
  const privateView =
    !actor.tokenId && canOperate(actor, 'admin.tasks.content');
  const result =
    privateView && task.taskResult
      ? (
          await toTaskView(
            { getReadUrl: (key) => getPrivateTaskReadUrl(typeKey, key) },
            task
          )
        ).result
      : undefined;
  return {
    moderation: info?.moderation,
    ...settlement,
    ...(privateView ? { prompt: task.prompt, result } : {}),
  };
}

async function creditSettlement(task: AiTask, creditId?: string | null) {
  const unknown = { creditAudit: 'review', netCredits: null } as const;
  const [row] = creditId
    ? await db()
        .select({
          transactionNo: credit.transactionNo,
          status: credit.status,
          credits: credit.credits,
          metadata: credit.metadata,
        })
        .from(credit)
        .where(
          and(
            eq(credit.id, creditId),
            eq(credit.userId, task.userId),
            eq(credit.transactionType, 'consume'),
            eq(credit.transactionScene, 'ai_task')
          )
        )
        .limit(1)
    : [];
  if (!row)
    return task.costCredits === 0 && !creditId
      ? ({ creditAudit: 'free', netCredits: 0 } as const)
      : unknown;
  const { metadata, ...charge } = row;
  const parsed = parse(metadata);
  const taskId =
    parsed && typeof parsed === 'object' && 'taskId' in parsed
      ? parsed.taskId
      : undefined;
  if (taskId !== undefined && taskId !== task.id) return unknown;
  if (
    taskId !== task.id ||
    charge.credits !== -task.costCredits ||
    !['active', 'deleted'].includes(charge.status)
  )
    return { ...unknown, charge };
  return charge.status === 'deleted'
    ? ({ charge, creditAudit: 'returned', netCredits: 0 } as const)
    : ({
        charge,
        creditAudit:
          task.status === 'failed' || task.status === 'canceled'
            ? 'review'
            : 'charged',
        netCredits: -charge.credits,
      } as const);
}

export async function detail({ actor, params }: AdminHandlerContext) {
  const [row] = await db()
    .select({
      task: t,
      typeKey: taskRun.typeKey,
      ...userIdentity(actor),
    })
    .from(t)
    .leftJoin(taskRun, eq(taskRun.id, t.id))
    .leftJoin(user, eq(t.userId, user.id))
    .leftJoin(guestIdentity, guestLink)
    .where(and(eq(t.id, params.id), visibleAi()))
    .limit(1);
  if (!row) return respErr('Task not found', { status: 404 });
  const { task, typeKey, ...identity } = row;
  return respData({
    id: task.id,
    status: task.status,
    updatedAt: task.updatedAt,
    ...identity,
    ...(await aiDetail(actor, task, typeKey ?? 'ai')),
  });
}

const r = taskRun;
const {
  deletedAt: _deletedAt,
  parameters: _parameters,
  ...runColumns
} = getTableColumns(r);
const legacyFields = {
  requestId: null,
  typeKey: 'ai',
  category: 'ai',
  stage: 'legacy',
  progress: null,
  businessId: null,
  source: null,
  errorCode: null,
  anomaly: null,
  startedAt: null,
  deadlineAt: null,
  version: null,
} as const;

function listParameters(request: Request) {
  const params = new URL(request.url).searchParams;
  const size = Number(params.get('pageSize') ?? 20);
  return { params, size, offset: (Number(params.get('page') ?? 1) - 1) * size };
}

function timeRange(
  params: URLSearchParams,
  at: typeof r.createdAt | typeof taskRequest.createdAt
) {
  return and(
    params.has('from')
      ? gte(at, new Date(Number(params.get('from'))))
      : undefined,
    params.has('until')
      ? lt(at, new Date(Number(params.get('until'))))
      : undefined
  );
}

// All current AI writes use this compact one-field JSON format. The list totals
// verify those rows in SQL. Detail separately parses older JSON and checks the
// historical taskInfo creditId fallback.
function matchesCanonicalCreditMetadata() {
  const provider = envConfigs.database_provider;
  if (provider === 'mysql')
    return sql`binary ${credit.metadata} = binary concat(${'{"taskId":'}, json_quote(${t.id}), ${'}'})`;
  const quote =
    provider === 'postgresql' || provider === 'postgres'
      ? sql`to_json(${t.id})::text`
      : sql`json_quote(${t.id})`;
  return sql`${credit.metadata} = (${'{"taskId":'} || ${quote} || ${'}'})`;
}

function commonRunSelection(credits: boolean, now: Date) {
  const creditJoin = and(
    eq(credit.id, t.creditId),
    eq(credit.userId, t.userId),
    eq(credit.transactionType, 'consume'),
    eq(credit.transactionScene, 'ai_task'),
    eq(credit.credits, sql`-${t.costCredits}`),
    matchesCanonicalCreditMetadata()
  );
  const billing = credits
    ? {
        costCredits: sql<number>`coalesce(${t.costCredits}, 0)`
          .mapWith(Number)
          .as('cost_credits'),
        netCredits: sql<number | null>`case
      when ${credit.status} = 'active' then -${credit.credits}
      when ${credit.status} = 'deleted' then 0
      when ${t.creditId} is null and coalesce(${t.costCredits}, 0) = 0 then 0
      else null
    end`
          .mapWith(Number)
          .as('net_credits'),
      }
    : {};
  const currentColumns = {
    ...runColumns,
    mediaType: t.mediaType,
    stale:
      sql`case when ${inArray(r.status, activeStatuses)} and ${lt(r.deadlineAt, now)} then 1 else 0 end`
        .mapWith(Number)
        .as('is_stale'),
    legacy: sql`0`.mapWith(Number).as('is_legacy'),
    ...billing,
  };
  const legacyColumns = {
    ...columns,
    ...Object.fromEntries(
      Object.entries(legacyFields).map(([key, value]) => [
        key,
        (value === null ? sql`null` : sql`${value}`).as(key),
      ])
    ),
    finishedAt: sql`null`.as('finished_at'),
    stale: sql`case when ${inArray(t.status, ['pending', 'processing'])}
      and ${lt(t.createdAt, new Date(now.getTime() - 30 * 60_000))} then 1 else 0 end`
      .mapWith(Number)
      .as('is_stale'),
    legacy: sql`1`.mapWith(Number).as('is_legacy'),
    ...billing,
  } as Record<string, unknown>;
  // Drizzle's set operators require the same fields in the same order.
  const current = db().select(currentColumns).from(r).leftJoin(t, runAndAiLink);
  const orderedLegacy = db()
    .select(
      Object.fromEntries(
        Object.keys(currentColumns).map((key) => [key, legacyColumns[key]])
      )
    )
    .from(t)
    .leftJoin(r, eq(r.id, t.id));
  const currentQuery = (
    credits ? current.leftJoin(credit, creditJoin) : current
  ).where(
    and(
      isNull(r.deletedAt),
      productTaskFilter(r.typeKey),
      isNull(t.deletedAt),
      or(ne(r.category, 'ai'), isNotNull(t.id))
    )
  );
  const legacyQuery = (
    credits ? orderedLegacy.leftJoin(credit, creditJoin) : orderedLegacy
  ).where(and(isNull(t.deletedAt), isNull(r.id)));
  return db().$with('admin_task_runs').as(currentQuery.unionAll(legacyQuery));
}

type RunListItem = Omit<
  typeof r.$inferSelect,
  'deletedAt' | 'parameters' | keyof typeof legacyFields
> & {
  [K in keyof typeof legacyFields]:
    | (typeof r.$inferSelect)[K]
    | (typeof legacyFields)[K];
} & {
  mediaType: string | null;
  costCredits?: number;
  netCredits?: number | null;
  stale: number | boolean;
  legacy: number | boolean;
};

function presentRun(row: RunListItem) {
  return {
    ...row,
    providerTaskId: validProviderTaskId(row.providerTaskId)
      ? row.providerTaskId
      : null,
    stale: Boolean(row.stale),
    legacy: Boolean(row.legacy),
  };
}

export async function listRuns({ request, actor }: AdminHandlerContext) {
  const { params, size, offset } = listParameters(request);
  const credits = creditRead(actor);
  const runs = commonRunSelection(credits, new Date());
  const status = params.get('status');
  const anomaly = params.get('anomaly');
  const search = params.get('search');
  const identity = userIdentity(actor);
  const anomalous = or(
    eq(runs.status, 'failed'),
    eq(runs.stale, 1),
    isNotNull(runs.anomaly),
    credits
      ? or(
          isNull(runs.netCredits),
          and(eq(runs.status, 'canceled'), sql`${runs.netCredits} > 0`),
          and(
            eq(runs.status, 'success'),
            sql`${runs.costCredits} > 0`,
            eq(runs.netCredits, 0)
          )
        )
      : undefined
  );
  const where = and(
    timeRange(params, runs.createdAt),
    userTypeFilter(params),
    status === 'stale'
      ? eq(runs.stale, 1)
      : status
        ? eq(runs.status, status)
        : undefined,
    anomaly === 'any'
      ? anomalous
      : anomaly === 'none'
        ? sql`not (${anomalous})`
        : anomaly
          ? eq(runs.anomaly, anomaly)
          : undefined,
    ...(
      [
        'typeKey',
        'category',
        'stage',
        'provider',
        'model',
        'mediaType',
      ] as const
    ).map((field) =>
      params.has(field) ? eq(runs[field], params.get(field)!) : undefined
    ),
    keywordMatch(search, {
      contains: identity.email
        ? [user.email, user.name, guestIdentity.email]
        : [],
      exact: [
        runs.id,
        runs.requestId,
        ...(validProviderTaskId(search?.trim()) ? [runs.providerTaskId] : []),
        runs.businessId,
        runs.userId,
      ],
    })
  );
  const source = db().with(runs);
  const counters = {
    total: count(),
    success: count(sql`case when ${runs.status} = 'success' then 1 end`),
    failed: count(sql`case when ${runs.status} = 'failed' then 1 end`),
    running: count(
      sql`case when ${inArray(runs.status, activeStatuses)} then 1 end`
    ),
    stale: count(sql`case when ${runs.stale} = 1 then 1 end`),
    canceled: count(sql`case when ${runs.status} = 'canceled' then 1 end`),
    anomalous: count(sql`case when ${anomalous} then 1 end`),
    ...(credits
      ? {
          credits: sql`coalesce(${sum(runs.costCredits)}, 0)`.mapWith(Number),
          netCredits: sql`coalesce(${sum(runs.netCredits)}, 0)`.mapWith(Number),
          unverifiedCredits: count(
            sql`case when ${isNull(runs.netCredits)} then 1 end`
          ),
        }
      : {}),
  };
  const groupBy = {
    typeKey: runs.typeKey,
    provider: runs.provider,
    model: runs.model,
    mediaType: runs.mediaType,
  };
  const rows = source
    .select({
      ...Object.fromEntries(
        Object.keys(runColumns).map((key) => [key, runs[key]])
      ),
      mediaType: runs.mediaType,
      stale: runs.stale,
      legacy: runs.legacy,
      anomalous: sql`case when ${anomalous} then 1 else 0 end`.mapWith(
        (value) => Number(value) === 1
      ),
      ...(credits
        ? { costCredits: runs.costCredits, netCredits: runs.netCredits }
        : {}),
      ...identity,
    })
    .from(runs)
    .leftJoin(user, eq(user.id, runs.userId))
    .leftJoin(guestIdentity, guestLink)
    .where(where);
  const [items, [totals], groups] = await Promise.all([
    rows
      .orderBy(desc(runs.createdAt), desc(runs.id))
      .limit(size)
      .offset(offset),
    source
      .select(counters)
      .from(runs)
      .leftJoin(user, eq(user.id, runs.userId))
      .leftJoin(guestIdentity, guestLink)
      .where(where),
    source
      .select({ ...groupBy, ...counters })
      .from(runs)
      .leftJoin(user, eq(user.id, runs.userId))
      .leftJoin(guestIdentity, guestLink)
      .where(where)
      .groupBy(...Object.values(groupBy))
      .orderBy(desc(count()), ...Object.values(groupBy))
      .limit(100),
  ]);
  return respData({ items: items.map(presentRun), groups, ...totals });
}

async function locateRun(id: string) {
  const [[run], [ai]] = await Promise.all([
    db().select().from(r).where(eq(r.id, id)).limit(1) as PromiseLike<
      (typeof r.$inferSelect)[]
    >,
    db().select().from(t).where(eq(t.id, id)).limit(1) as PromiseLike<AiTask[]>,
  ]);
  if (run) {
    if (run.deletedAt || getTaskType(run.typeKey)?.logCategory) return;
    if (run.category !== 'ai') return { run, ai: undefined };
    if (!ai || ai.deletedAt || ai.userId !== run.userId) return;
    return { run, ai };
  }
  if (ai && !ai.deletedAt) return { run: undefined, ai };
}

export async function runDetail({ actor, params }: AdminHandlerContext) {
  const found = await locateRun(params.id);
  if (!found) return respErr('Task not found', { status: 404 });
  const { run, ai } = found;
  const credits = creditRead(actor);
  const userId = run?.userId || ai?.userId;
  const [identity] = userId
    ? await db()
        .select(userIdentity(actor))
        .from(user)
        .leftJoin(guestIdentity, guestLink)
        .where(eq(user.id, userId))
        .limit(1)
    : [];
  const aiFields = ai ? await aiDetail(actor, ai, run?.typeKey ?? 'ai') : {};
  if (run) {
    const { deletedAt: _deletedAt, parameters, ...record } = run;
    return respData({
      ...presentRun({
        ...record,
        mediaType: ai?.mediaType ?? null,
        legacy: false,
        stale:
          !!run.deadlineAt &&
          +run.deadlineAt < Date.now() &&
          activeStatuses.includes(run.status),
      }),
      ...identity,
      ...aiFields,
      ...(credits
        ? {
            costCredits: ai?.costCredits ?? 0,
            ...(!ai ? { creditAudit: 'free', netCredits: 0 } : {}),
          }
        : {}),
      parameters: safeTaskFields(
        parse(parameters),
        getTaskType(run.typeKey)?.parameterFields ?? []
      ),
    });
  }
  if (!ai) return respErr('Task not found', { status: 404 });
  return respData({
    ...presentRun({
      ...legacyFields,
      id: ai.id,
      userId: ai.userId,
      provider: ai.provider,
      model: ai.model,
      providerTaskId: ai.taskId,
      mediaType: ai.mediaType,
      status: ai.status,
      createdAt: ai.createdAt,
      updatedAt: ai.updatedAt,
      finishedAt: null,
      legacy: true,
      stale:
        ['pending', 'processing'].includes(ai.status) &&
        +ai.createdAt < Date.now() - 30 * 60_000,
    }),
    ...identity,
    ...aiFields,
    ...(credits ? { costCredits: ai.costCredits } : {}),
    parameters: {},
  });
}

export async function rejections({ request, actor }: AdminHandlerContext) {
  const { params, size, offset } = listParameters(request);
  const identity = userIdentity(actor);
  const where = and(
    productTaskFilter(taskRequest.typeKey),
    timeRange(params, taskRequest.createdAt),
    userTypeFilter(params),
    ...(['typeKey', 'stage', 'reason'] as const).map((field) =>
      params.has(field) ? eq(taskRequest[field], params.get(field)!) : undefined
    ),
    keywordMatch(params.get('search'), {
      contains: identity.email
        ? [user.email, user.name, guestIdentity.email]
        : [],
      exact: [taskRequest.id, taskRequest.userId],
    })
  );
  const [items, [totals]] = await Promise.all([
    db()
      .select({ ...getTableColumns(taskRequest), ...identity })
      .from(taskRequest)
      .leftJoin(user, eq(taskRequest.userId, user.id))
      .leftJoin(guestIdentity, guestLink)
      .where(where)
      .orderBy(desc(taskRequest.createdAt), desc(taskRequest.id))
      .limit(size)
      .offset(offset),
    db()
      .select({
        total: count(),
        occurrences: sql`coalesce(${sum(taskRequest.occurrences)}, 0)`.mapWith(
          Number
        ),
      })
      .from(taskRequest)
      .leftJoin(user, eq(taskRequest.userId, user.id))
      .leftJoin(guestIdentity, guestLink)
      .where(where),
  ]);
  return respData({ items, ...totals });
}

export async function logs({
  request,
  actor,
  params: { id },
}: AdminHandlerContext) {
  const { size, offset } = listParameters(request);
  const found = await locateRun(id);
  if (!found) return respErr('Task not found', { status: 404 });
  if (!found.run) return respData({ items: [], total: 0, legacy: true });
  const where = eq(taskEvent.runId, id);
  const [events, [{ total }]] = await Promise.all([
    db()
      .select()
      .from(taskEvent)
      .where(where)
      .orderBy(desc(taskEvent.version))
      .limit(size)
      .offset(offset) as PromiseLike<(typeof taskEvent.$inferSelect)[]>,
    db().select({ total: count() }).from(taskEvent).where(where),
  ]);
  const fields = creditRead(actor)
    ? taskDetailFields
    : taskDetailFields.filter((key) => key !== 'credits');
  return respData({
    items: events.map(({ detail, ...event }) => ({
      ...event,
      detail: safeTaskFields(parse(detail), fields),
    })),
    total,
    legacy: false,
  });
}
