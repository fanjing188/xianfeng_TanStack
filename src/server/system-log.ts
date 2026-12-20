import { db } from '@/core/db';
import { systemLog } from '@/config/db/schema';
import { getUuid } from '@/lib/hash';
import { safeLogId } from '@/lib/log-fields';

type SystemLogInput = {
  category: 'sync' | 'scheduled' | 'exception' | 'audit' | 'other';
  level: 'success' | 'warning' | 'error' | 'pending';
  event: string;
  source: string;
  actorId?: string;
  code?: string;
  durationMs?: number;
  reference?: string;
};

const stableCode = /^[a-zA-Z0-9_.:-]{1,96}$/;
export async function recordSystemLog(input: SystemLogInput): Promise<void> {
  try {
    if (!stableCode.test(input.event) || !stableCode.test(input.source)) return;
    await db()
      .insert(systemLog)
      .values({
        id: getUuid(),
        category: input.category,
        level: input.level,
        event: input.event,
        source: input.source,
        actorId: safeLogId(input.actorId),
        code: input.code && stableCode.test(input.code) ? input.code : null,
        reference: safeLogId(input.reference),
        durationMs:
          typeof input.durationMs !== 'number' ||
          !Number.isFinite(input.durationMs)
            ? null
            : Math.max(0, Math.min(2147483647, Math.round(input.durationMs))),
        createdAt: new Date(),
      });
  } catch {
    console.warn('system_log_write_failed');
  }
}
