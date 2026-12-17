import { change, create, dashboard, history } from '@/modules/rewards/service';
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
  action: 'create' | 'update' | 'publish' | 'pause' | 'end'
) {
  return async ({ request }: AdminHandlerContext) => {
    const data = await request.json();
    try {
      if (action === 'create')
        return respData({ id: await create(data.config) });
      await change(data.id, data.revision, action, data.config);
      return respData({ id: data.id });
    } catch {
      return respErr('reward_conflict', { status: 409 });
    }
  };
}
