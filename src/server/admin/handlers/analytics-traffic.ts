import {
  getTrafficBots,
  getTrafficFunnel,
  getTrafficOverview,
  getTrafficSamples,
} from '@/modules/traffic/service';
import { respData } from '@/lib/resp';
import type { TrafficClass, TrafficRange } from '@/lib/traffic-types';

import type { AdminHandlerContext } from '../types';

// runAdminRoute validates input and reconstructs the request from the contract.
function rangeOf(params: URLSearchParams): TrafficRange {
  return (params.get('range') as TrafficRange | null) ?? '7d';
}

export async function overview({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  return respData(await getTrafficOverview({ range: rangeOf(searchParams) }));
}

export async function bots({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  return respData(await getTrafficBots({ range: rangeOf(searchParams) }));
}

export async function funnel({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  return respData(
    await getTrafficFunnel({
      range: rangeOf(searchParams),
      source: searchParams.get('source') ?? undefined,
      country: searchParams.get('country') ?? undefined,
      pathGroup: searchParams.get('pathGroup') ?? undefined,
    })
  );
}

export async function samples({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  const page = searchParams.get('page');
  const pageSize = searchParams.get('pageSize');
  return respData(
    await getTrafficSamples({
      range: rangeOf(searchParams),
      trafficClass:
        (searchParams.get('trafficClass') as TrafficClass | null) ?? undefined,
      search: searchParams.get('search') ?? undefined,
      page: page === null ? undefined : Number(page),
      pageSize: pageSize === null ? undefined : Number(pageSize),
    })
  );
}
