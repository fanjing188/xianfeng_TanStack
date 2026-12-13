import { toTaskView } from '@/server/ai-tasks/moderation';
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { R2Provider } from '@/core/storage';
import { credit, aiTask as t, user } from '@/config/db/schema';
import { getStorage } from '@/modules/storage/service';
import { respData, respErr } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';

import { canOperate } from '../auth';
import type { AdminHandlerContext } from '../types';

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
  costCredits: t.costCredits,
};
export async function list({ request, actor }: AdminHandlerContext) {
  const p = new URL(request.url).searchParams;
  const page = Number(p.get('page') ?? 1),
    size = Number(p.get('pageSize') ?? 20);
  const status = p.get('status');
  const cutoff = new Date(Date.now() - 30 * 60_000);
  const stale = and(
    inArray(t.status, ['pending', 'processing']),
    lt(t.createdAt, cutoff)
  );
  const email = canOperate(actor, 'admin.users.read');
  const where = and(
    isNull(t.deletedAt),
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
    keywordMatch(p.get('search'), {
      contains: email ? [user.email, user.name] : [],
      exact: [t.id, t.taskId, t.userId],
    })
  );
  const items = await db()
    .select({
      ...columns,
      stale: sql`case when ${stale} then 1 else 0 end`.mapWith(Number),
      ...(email ? { email: user.email, name: user.name } : {}),
    })
    .from(t)
    .leftJoin(user, eq(t.userId, user.id))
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
      credits: sql`sum(${t.costCredits})`.mapWith(Number),
    })
    .from(t)
    .leftJoin(user, eq(t.userId, user.id))
    .where(where)
    .groupBy(t.provider, t.model, t.mediaType)
    .orderBy(desc(count()));
  const totals = {
    total: 0,
    success: 0,
    failed: 0,
    running: 0,
    stale: 0,
    credits: 0,
  };
  for (const group of groups)
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      totals[key] += group[key];
  return respData({
    items: items.map((item: (typeof items)[number]) => ({
      ...item,
      stale: !!item.stale,
    })),
    groups,
    ...totals,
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
      output: z.enum(['allow', 'disabled']).optional(),
      failure: z
        .enum([
          'generation_failed',
          'output_blocked',
          'moderation_unavailable',
          'result_unavailable',
        ])
        .optional(),
    })
    .optional(),
});
export async function detail({ actor, params }: AdminHandlerContext) {
  const [task] = await db()
    .select()
    .from(t)
    .where(and(eq(t.id, params.id), isNull(t.deletedAt)))
    .limit(1);
  if (!task) return respErr('Task not found', { status: 404 });
  const info = infoSchema.safeParse(parse(task.taskInfo)).data;
  const creditId = task.creditId || info?.creditId;
  const [charge] =
    creditId && canOperate(actor, 'admin.credits.read')
      ? await db()
          .select({
            transactionNo: credit.transactionNo,
            status: credit.status,
            credits: credit.credits,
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
  const privateView = !actor.tokenId && canOperate(actor, 'admin.*');
  let result;
  if (privateView && task.taskResult) {
    const view = await toTaskView(
      {
        getReadUrl: async (key) => {
          if (!/^moderated-ai\/[\w-]+\/[\w-]+$/.test(key)) return '';
          try {
            const provider = (await getStorage())?.getProvider('r2');
            return provider instanceof R2Provider
              ? await provider.signReadUrl(key)
              : '';
          } catch {
            return '';
          }
        },
      },
      task
    );
    result = view.result;
  }
  return respData({
    id: task.id,
    status: task.status,
    updatedAt: task.updatedAt,
    moderation: info?.moderation,
    charge,
    ...(privateView ? { prompt: task.prompt, result } : {}),
  });
}
