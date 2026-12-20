import { respData } from '@/lib/resp';
import type { TrafficRange } from '@/lib/traffic-types';

import type { AdminHandlerContext } from '../types';

export async function searchSummary() {
  const { getSyncedSearchSummary } =
    await import('@/server/traffic/google-sync-reports');
  return respData(await getSyncedSearchSummary());
}

// The admin operation schemas validate the parameters before dispatch.
export async function search({ request }: AdminHandlerContext) {
  const params = new URL(request.url).searchParams;
  const { getSyncedSearchReport } =
    await import('@/server/traffic/google-sync-reports');
  return respData(await getSyncedSearchReport(params.get('group')!));
}

export async function ga4({ request }: AdminHandlerContext) {
  const params = new URL(request.url).searchParams;
  const range = (params.get('range') ?? '7d') as TrafficRange;
  const { getSyncedGaReport } =
    await import('@/server/traffic/google-sync-reports');
  return respData(
    await getSyncedGaReport(range, params.get('group') ?? undefined)
  );
}

export async function history({ request }: AdminHandlerContext) {
  const provider = new URL(request.url).searchParams.get('provider') as
    | 'gsc'
    | 'ga4';
  const { getSyncedHistoryReport } =
    await import('@/server/traffic/google-sync-reports');
  return respData(await getSyncedHistoryReport(provider));
}
