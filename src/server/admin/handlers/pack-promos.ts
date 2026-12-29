import { matchPermission } from '@/core/auth/rbac';
import { packCommandSchema } from '@/lib/pack-promo';
import { respData, respErr } from '@/lib/resp';

import type { AdminHandlerContext } from '../types';

export async function GET() {
  const { getPackPromos } = await import('@/modules/payment/pack-promos');
  return respData(await getPackPromos(), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function POST({ request, actor }: AdminHandlerContext) {
  // The response includes the updated report with internal budget counters.
  if (!matchPermission('admin.promotions.read', actor.permissions))
    return respErr('Permission denied', { status: 403 });
  const input = packCommandSchema.parse(await request.json());
  if (
    input.action === 'publish' &&
    !matchPermission('admin.promotions.pack.publish', actor.permissions)
  )
    return respErr('Permission denied', { status: 403 });
  const { savePackPromo } = await import('@/modules/payment/pack-promos');
  try {
    await savePackPromo(input);
  } catch (error) {
    if (
      error instanceof Error &&
      /^(pack_promo_(not_found|overlap|expired|invalid|invalid_transition|stale|budget_in_use)|activity_type_[a-z_]+)$/.test(
        error.message
      )
    )
      return respErr(error.message, { status: 409 });
    throw error;
  }
  return GET();
}

export async function preflight({ request }: AdminHandlerContext) {
  const input = packCommandSchema.parse(await request.json());
  const { preflightPackPromo } = await import('@/modules/payment/pack-promos');
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    return respData(
      { ...(await preflightPackPromo(input)), blockers: [], warnings: [] },
      { headers }
    );
  } catch (error) {
    if (
      error instanceof Error &&
      /^(pack_promo_|activity_type_)[a-z_]+$/.test(error.message)
    )
      return respData({ blockers: [error.message], warnings: [] }, { headers });
    throw error;
  }
}
