import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { db } from '@/core/db';
import {
  adminExecution,
  systemLog,
  taskEvent,
  taskRequest,
  taskRun,
  user,
} from '@/config/db/schema';
import { taskCode, taskTypes } from '@/config/tasks';
import { adminOperations } from '@/lib/admin-operations';
import { safeLogId } from '@/lib/log-fields';
import { respData, respErr } from '@/lib/resp';

import { canOperate } from '../auth';
import type { AdminHandlerContext } from '../types';

const writes = adminOperations
  .filter((op) => !op.readOnly)
  .map((op) => op.name);
function logSources(canAudit: boolean) {
  const registered = taskTypes.filter(
    (type) => type.logCategory && taskCode.test(type.key)
  );
  // Keys are app configuration and match taskCode. Keep them as SQL literals
  // so adding system job types does not consume D1's statement bind budget.
  const systems = sql.join(
    registered.map((type) => sql.raw("'" + type.key + "'")),
    sql`, `
  );
  const sources = [
    sql`select 'system' as origin, id as entry_id, category as kind, level as severity,
      event as action_name, source as channel, actor_id, code as diagnostic, reference as target_id,
      created_at as occurred, null as ended, duration_ms as elapsed, null as triggered_by
      from ${systemLog} ${canAudit ? sql.empty() : sql`where category <> 'audit'`}`,
  ];
  if (registered.length) {
    const kind = sql`case type_key ${sql.join(
      registered.map(
        (type) =>
          sql`when ${sql.raw("'" + type.key + "'")} then ${type.logCategory}`
      ),
      sql` `
    )} else 'other' end`;
    sources.unshift(
      sql`select 'run' as origin, id as entry_id,
      ${kind} as kind,
      case when status='success' then 'success' when error_code='partial_sync' then 'warning'
        when status in ('failed','canceled') then 'error' else 'pending' end as severity,
      type_key as action_name, coalesce(provider,source,'system') as channel,
      user_id as actor_id, error_code as diagnostic, id as target_id,
      created_at as occurred, finished_at as ended, null as elapsed, source as triggered_by
      from ${taskRun} where deleted_at is null and type_key in (${systems})`,
      sql`select 'request', id, ${kind},
      'warning', type_key, 'request', user_id, reason, id, created_at, null, duration_ms, null
      from ${taskRequest} where type_key in (${systems})`
    );
  }
  if (canAudit)
    sources.push(sql`select 'admin', id, 'audit',
    case status when 'completed' then 'success' when 'failed' then 'error'
      when 'pending' then 'pending' else 'warning' end,
    operation, case when token_id is null then 'admin' else 'agent' end,
    user_id, status, target_id, created_at, completed_at, null, null
    from ${adminExecution} where operation in ${writes}`);
  return sql`(${sql.join(sources, sql` union all `)}) as entries`;
}

function contains(value: string | null, ...columns: SQL[]) {
  if (!value?.trim()) return;
  const term = '%' + value.trim().toLowerCase().replace(/[!%_]/g, '!$&') + '%';
  return or(
    ...columns.map((col) => sql`lower(${col}) like ${term} escape '!'`)
  );
}

const occurred = sql<Date>`entries.occurred`.mapWith(systemLog.createdAt);
const after = (n: number) =>
  gte(occurred, sql.param(new Date(n), systemLog.createdAt));
const before = (n: number) =>
  lt(occurred, sql.param(new Date(n), systemLog.createdAt));

export async function listLogs({ request, actor }: AdminHandlerContext) {
  const actorName = canOperate(actor, 'admin.users.read')
    ? sql`coalesce(${user.name}, entries.actor_id)`
    : sql`entries.actor_id`;
  const canAudit = !actor.tokenId && canOperate(actor, 'admin.logs.audit.read');
  const params = new URL(request.url).searchParams;
  const category = params.get('category');
  if (category === 'audit' && !canAudit)
    return respErr('Forbidden', { status: 403 });
  const level = params.get('level');
  const from = Number(params.get('from'));
  const until = Number(params.get('until'));
  if (params.has('until') && until <= from)
    return respErr('Invalid time range', { status: 400 });
  const size = Number(params.get('pageSize') || 20);
  const offset = (Number(params.get('page') || 1) - 1) * size;
  const source = logSources(canAudit);
  const keyword = params.get('q')?.trim() || null;
  const copiedId = keyword?.match(/^(run|request|system|admin):(.+)$/);
  const target = safeLogId(keyword);
  const where = and(
    category ? eq(sql`entries.kind`, category) : undefined,
    level ? eq(sql`entries.severity`, level) : undefined,
    from ? after(from) : undefined,
    until ? before(until) : undefined,
    contains(params.get('source'), sql`entries.channel`),
    contains(params.get('actor'), actorName, sql`entries.actor_id`),
    copiedId
      ? and(
          eq(sql`entries.origin`, copiedId[1]),
          eq(sql`entries.entry_id`, copiedId[2])
        )
      : or(
          target ? eq(sql`entries.target_id`, target) : undefined,
          contains(
            keyword,
            sql`entries.action_name`,
            sql`entries.channel`,
            sql`entries.diagnostic`,
            sql`entries.entry_id`,
            actorName
          )
        )
  );
  const day = 86400000;
  const today = Math.floor(Date.now() / day) * day;
  const joinActor = eq(user.id, sql`entries.actor_id`);
  const [rows, [{ total }], [stats]] = await Promise.all([
    db()
      .select({
        trigger: sql`entries.triggered_by`,
        origin: sql`entries.origin`,
        id: sql`entries.entry_id`,
        category: sql`entries.kind`,
        level: sql`entries.severity`,
        source: sql`entries.channel`,
        event: sql`entries.action_name`,
        actor: actorName,
        code: sql`entries.diagnostic`,
        reference: sql`entries.target_id`,
        createdAt: occurred,
        ended: sql`entries.ended`.mapWith(systemLog.createdAt),
        durationMs: sql`entries.elapsed`,
      })
      .from(source)
      .leftJoin(user, joinActor)
      .where(where)
      .orderBy(
        desc(occurred),
        desc(sql`entries.origin`),
        desc(sql`entries.entry_id`)
      )
      .limit(size)
      .offset(offset),
    db()
      .select({ total: count() })
      .from(source)
      .leftJoin(user, joinActor)
      .where(where),
    db()
      .select({
        today: count(),
        warning: count(sql`case when severity='warning' then 1 end`),
        error: count(sql`case when severity='error' then 1 end`),
        audit: count(sql`case when kind='audit' then 1 end`),
      })
      .from(source)
      .where(and(after(today), before(today + day))),
  ]);
  const runIds = rows.flatMap(
    ({ origin, id }: { origin: string; id: string }) =>
      origin === 'run' ? [id] : []
  );
  type Step = { stage: string; status: string; createdAt: number };
  const history = new Map<string, Step[]>();
  if (runIds.length) {
    for (let offset = 0; offset < runIds.length; offset += 90) {
      const events = await db()
        .select({
          runId: taskEvent.runId,
          stage: taskEvent.stage,
          status: taskEvent.status,
          createdAt: taskEvent.createdAt,
        })
        .from(taskEvent)
        .where(inArray(taskEvent.runId, runIds.slice(offset, offset + 90)))
        .orderBy(asc(taskEvent.version));
      for (const event of events) {
        const steps = history.get(event.runId) ?? [];
        steps.push({
          stage: event.stage,
          status: event.status,
          createdAt: event.createdAt.getTime(),
        });
        history.set(event.runId, steps);
      }
    }
  }
  const items = rows.map(
    ({
      origin,
      id,
      ended,
      createdAt,
      durationMs,
      reference,
      ...row
    }: {
      origin: string;
      id: string;
      ended: Date | null;
      createdAt: Date;
      durationMs: number | null;
      reference: string | null;
    }) => ({
      ...row,
      id: origin + ':' + id,
      steps: origin === 'run' ? history.get(id) : undefined,
      reference: safeLogId(reference),
      createdAt: createdAt.getTime(),
      durationMs: ended
        ? Math.max(0, ended.getTime() - createdAt.getTime())
        : durationMs,
    })
  );
  return respData({ items, total: Number(total), stats, canAudit });
}
