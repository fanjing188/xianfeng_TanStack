import { capabilities } from '@/product/capabilities';

import { getReport, REPORT_MAX_DAYS } from '@/modules/analytics/service';
import { respData, respErr } from '@/lib/resp';
import type { GrowthGranularity, GrowthRange } from '@/lib/traffic-growth';
import type { TrafficRange } from '@/lib/traffic-types';

import type { AdminHandlerContext } from '../types';

const DAY_MS = 24 * 60 * 60 * 1000;

// Input shape is validated by the operation schema in lib/admin-operations.
export async function GET({ request }: AdminHandlerContext) {
  try {
    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view');
    if (view && (!capabilities.trafficAnalytics || !capabilities.billing))
      return respErr('Not Found', { status: 404 });

    const privateHeaders = {
      headers: { 'Cache-Control': 'private, no-store' },
    };
    if (view === 'daily_payments') {
      const { getDailyPaymentCounts } =
        await import('@/modules/analytics/attribution');
      return respData(
        await getDailyPaymentCounts({
          range: (searchParams.get('range') ?? '7d') as GrowthRange,
          granularity: (searchParams.get('granularity') ?? undefined) as
            | GrowthGranularity
            | undefined,
          group: searchParams.get('group') ?? undefined,
        }),
        privateHeaders
      );
    }
    if (view === 'attribution' || view === 'revenue') {
      const { getPaymentAttribution } =
        await import('@/modules/analytics/attribution');
      const range = (searchParams.get('range') ?? '7d') as TrafficRange;
      const report = await getPaymentAttribution(range);
      const { from, to, totals } = report;
      return respData(
        view === 'revenue' ? { range, from, to, totals } : report,
        privateHeaders
      );
    }
    const to = searchParams.get('to')
      ? new Date(searchParams.get('to')!)
      : new Date();
    const from = searchParams.get('from')
      ? new Date(searchParams.get('from')!)
      : new Date(to.getTime() - DAY_MS);
    if (from >= to) return respErr('`from` must be before `to`');
    if (to.getTime() - from.getTime() > REPORT_MAX_DAYS * DAY_MS)
      return respErr(`The period can span at most ${REPORT_MAX_DAYS} days`);
    const compare = searchParams.get('compare') !== 'false';
    return respData(await getReport({ from, to, compare }));
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}
