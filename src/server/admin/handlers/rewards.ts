import { AtomicGuardError } from '@/core/db/atomic';
import {
  change,
  create,
  dashboard,
  history,
  removeDraft,
} from '@/modules/rewards/service';
import { respData, respErr } from '@/lib/resp';

import type { AdminHandlerContext } from '../types';

export async function overview({ request }: AdminHandlerContext) {
  const params = new URL(request.url).searchParams;
  return respData(
    {
      ...(await dashboard()),
      records: await history(
        undefined,
        params.get('campaign') || undefined,
        Number(params.get('page') || 1)
      ),
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
export function write(
  action: 'create' | 'update' | 'publish' | 'pause' | 'end' | 'delete'
) {
  return async ({ request }: AdminHandlerContext) => {
    const data = await request.json();
    try {
      if (action === 'create')
        return respData({ id: await create(data.config) });
      if (action === 'delete') await removeDraft(data.id, data.revision);
      else await change(data.id, data.revision, action, data.config);
      return respData({ id: data.id });
    } catch (error) {
      if (
        error instanceof AtomicGuardError &&
        error.message.startsWith('activity_type_')
      )
        return respErr(error.message, { status: 409 });
      if (error instanceof Error) {
        if (error.message === 'missing')
          return respErr('reward_conflict', { status: 409 });
        if (
          /^reward_(conflict|limit_below_used|locked|closed|not_draft)$/.test(
            error.message
          )
        )
          return respErr(error.message, { status: 409 });
      }
      throw error;
    }
  };
}
