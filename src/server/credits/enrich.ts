import { desc, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { aiTask, credit, order } from '@/config/db/schema';
import type {
  CreditFeature,
  CreditMediaType,
  UserCreditFeature,
} from '@/lib/credit-labels';

type CreditReference = Pick<
  typeof credit.$inferSelect,
  'id' | 'userId' | 'transactionScene' | 'metadata' | 'orderNo' | 'description'
>;
type TaskReference = Pick<
  typeof aiTask.$inferSelect,
  'id' | 'creditId' | 'userId' | 'model' | 'mediaType' | 'status' | 'options'
>;
type OrderReference = Pick<
  typeof order.$inferSelect,
  'orderNo' | 'userId' | 'productName' | 'planName'
>;

const mediaTypes: ReadonlySet<string> = new Set<CreditMediaType>([
  'image',
  'video',
  'audio',
  'text',
]);

function displayIdentifier(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(value)
    ? value
    : undefined;
}

function parseObject(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Historical rows may contain missing or malformed JSON.
  }
  return {};
}

async function lookup<T>(
  ids: string[],
  query: (chunk: string[]) => PromiseLike<T[]>
): Promise<T[]> {
  const uniqueIds = [...new Set(ids)];
  const rows: T[] = [];
  // Keep each statement under D1's 100 bound parameters.
  for (let index = 0; index < uniqueIds.length; index += 90) {
    rows.push(...(await query(uniqueIds.slice(index, index + 90))));
  }
  return rows;
}

function findTasks(
  column: typeof aiTask.id | typeof aiTask.creditId,
  ids: string[]
) {
  return lookup<TaskReference>(ids, (chunk) =>
    db()
      .select({
        id: aiTask.id,
        creditId: aiTask.creditId,
        userId: aiTask.userId,
        model: aiTask.model,
        mediaType: aiTask.mediaType,
        status: aiTask.status,
        options: aiTask.options,
      })
      .from(aiTask)
      .where(inArray(column, chunk))
      .orderBy(desc(aiTask.createdAt), desc(aiTask.id))
  );
}

export async function enrichCredits(
  rows: CreditReference[],
  access = { tasks: true, orders: true }
): Promise<Map<string, CreditFeature>> {
  const references = rows.map((row) => {
    const { taskId } = access.tasks ? parseObject(row.metadata) : {};
    return {
      row,
      taskId: typeof taskId === 'string' && taskId ? taskId : undefined,
    };
  });
  const [linkedTasks, referencedTasks, orders] = await Promise.all([
    findTasks(aiTask.creditId, access.tasks ? rows.map(({ id }) => id) : []),
    findTasks(
      aiTask.id,
      references.flatMap(({ taskId }) => (taskId ? [taskId] : []))
    ),
    lookup<OrderReference>(
      access.orders
        ? rows.flatMap(({ orderNo }) => (orderNo ? [orderNo] : []))
        : [],
      (chunk) =>
        db()
          .select({
            orderNo: order.orderNo,
            userId: order.userId,
            productName: order.productName,
            planName: order.planName,
          })
          .from(order)
          .where(inArray(order.orderNo, chunk))
    ),
  ]);

  const ownerByCredit = new Map(rows.map((row) => [row.id, row.userId]));
  const tasksByCredit = new Map<string, TaskReference>();
  for (const task of linkedTasks) {
    if (
      task.creditId &&
      task.userId === ownerByCredit.get(task.creditId) &&
      !tasksByCredit.has(task.creditId)
    ) {
      tasksByCredit.set(task.creditId, task);
    }
  }
  const tasksById = new Map(referencedTasks.map((task) => [task.id, task]));
  const ordersByNo = new Map(
    orders.map((purchase) => [purchase.orderNo, purchase])
  );

  const features = new Map<string, CreditFeature>();
  for (const { row, taskId } of references) {
    const reference = taskId ? tasksById.get(taskId) : undefined;
    const task =
      tasksByCredit.get(row.id) ??
      (reference?.userId === row.userId ? reference : undefined);
    if (task || row.transactionScene === 'ai_task' || taskId) {
      const { tool, mode, quality, ratio } = parseObject(task?.options ?? null);
      features.set(row.id, {
        kind: 'ai_tool',
        toolId: displayIdentifier(tool),
        mode:
          displayIdentifier(mode) ??
          (quality === 'high'
            ? 'professional'
            : quality === 'standard'
              ? 'smart'
              : undefined),
        ratio:
          typeof ratio === 'string' && /^(auto|[1-9]\d?:[1-9]\d?)$/.test(ratio)
            ? ratio
            : undefined,
        model: task?.model,
        mediaType:
          task && mediaTypes.has(task.mediaType)
            ? (task.mediaType as CreditMediaType)
            : undefined,
        taskId: task?.id,
        taskStatus: task?.status,
      });
    } else if (row.orderNo) {
      if (!access.orders) continue;
      const purchase = ordersByNo.get(row.orderNo);
      if (purchase && purchase.userId !== row.userId) continue;
      features.set(row.id, {
        kind: 'order',
        orderNo: row.orderNo,
        productName: purchase?.productName,
        planName: purchase?.planName,
      });
    } else if (
      row.transactionScene === 'daily_checkin' ||
      row.transactionScene === 'campaign_reward'
    ) {
      features.set(row.id, { kind: 'campaign', title: row.description || '' });
    } else if (
      row.transactionScene === 'admin_deduct' ||
      row.transactionScene === 'gift' ||
      row.transactionScene === 'reward'
    ) {
      features.set(row.id, {
        kind: 'system',
        detail: row.description || undefined,
      });
    }
  }
  return features;
}

export function userCreditFeature(
  feature?: CreditFeature
): UserCreditFeature | null {
  switch (feature?.kind) {
    case 'campaign':
      return feature;
    case 'ai_tool':
      return {
        kind: 'ai_tool',
        toolId: feature.toolId,
        mode: feature.mode,
        mediaType: feature.mediaType,
      };
    case 'order':
      return {
        kind: 'order',
        productName: feature.productName,
        planName: feature.planName,
      };
    case 'system':
      return { kind: 'system' };
    default:
      return null;
  }
}
