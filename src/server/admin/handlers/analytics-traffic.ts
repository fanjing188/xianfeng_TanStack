import {
  getTrafficBots,
  getTrafficFunnel,
  getTrafficOverview,
  getTrafficPages,
  getTrafficSamples,
} from '@/modules/traffic/service';
import { respData, respErr } from '@/lib/resp';
import type { GrowthGranularity, GrowthRange } from '@/lib/traffic-growth';
import type {
  CrawlerSamplesResponse,
  CrawlerStatus,
  TrafficClass,
  TrafficRange,
} from '@/lib/traffic-types';

import type { AdminHandlerContext } from '../types';

// runAdminRoute validates input and reconstructs the request from the contract.
function rangeOf(params: URLSearchParams): TrafficRange {
  return (params.get('range') as TrafficRange | null) ?? '7d';
}

function paginationOf(params: URLSearchParams) {
  const page = params.get('page');
  const pageSize = params.get('pageSize');
  return {
    range: rangeOf(params),
    page: page === null ? undefined : Number(page),
    pageSize: pageSize === null ? undefined : Number(pageSize),
  };
}

function crawlerFiltersOf(params: URLSearchParams) {
  return {
    family: params.get('family') ?? undefined,
    group: params.get('group') ?? undefined,
    status: (params.get('status') as CrawlerStatus | null) ?? undefined,
    asOf: params.get('asOf') ?? undefined,
  };
}

export async function overview({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  const range = rangeOf(searchParams);
  const view = searchParams.get('view');
  const options = { headers: { 'Cache-Control': 'private, no-store' } };
  if (view === 'growth') {
    const { getTrafficGrowth, InvalidGrowthBucket } =
      await import('@/modules/traffic/growth');
    try {
      return respData(
        await getTrafficGrowth({
          range: (searchParams.get('range') ?? '7d') as GrowthRange,
          granularity: (searchParams.get('granularity') ?? undefined) as
            | GrowthGranularity
            | undefined,
          group: searchParams.get('group') ?? undefined,
          bucket: searchParams.get('bucket') ?? undefined,
        }),
        options
      );
    } catch (error) {
      if (error instanceof InvalidGrowthBucket)
        return respErr(error.message, { ...options, status: 400 });
      throw error;
    }
  }
  if (view === 'lifecycle') {
    const { getPageLifecycle } = await import('@/modules/traffic/lifecycle');
    const days = Number(searchParams.get('days') ?? 7) as 7 | 14 | 28 | 56;
    return respData(await getPageLifecycle(days), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  if (searchParams.get('view') === 'pages') {
    return respData(
      await getTrafficPages({
        range,
        group: searchParams.get('group') ?? undefined,
      })
    );
  }
  return respData(await getTrafficOverview({ range }));
}

export async function bots({ request }: AdminHandlerContext) {
  const { searchParams } = new URL(request.url);
  if (searchParams.get('view') === 'edge') {
    const { edgeReport } = await import('@/server/traffic/geo-edge');
    return respData(await edgeReport(searchParams.get('family') ?? ''), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  if (searchParams.get('view') === 'geo') {
    const [{ getGeoReport }, { geoFeedHealth }, { isEdgeConfigured }] =
      await Promise.all([
        import('@/modules/traffic/geo'),
        import('@/server/traffic/geo-verifier'),
        import('@/server/traffic/geo-edge'),
      ]);
    const data = await getGeoReport({
      ...paginationOf(searchParams),
      ...crawlerFiltersOf(searchParams),
      range: searchParams.get('range') ?? undefined,
      platform: searchParams.get('platform') ?? undefined,
      purpose: searchParams.get('purpose') ?? undefined,
      from: searchParams.get('from') ?? undefined,
      to: searchParams.get('to') ?? undefined,
    });
    const { googleFeedHealth } =
      await import('@/server/traffic/googlebot-verifier');
    data.feeds = [googleFeedHealth(), ...geoFeedHealth()];
    for (const feed of data.feeds) {
      if (feed.state === 'stale' || feed.state === 'error')
        data.alerts.push({ code: 'feed', path: '', family: feed.family });
    }
    return respData(
      { ...data, edgeConfigured: isEdgeConfigured() },
      {
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
  const view = searchParams.get('view');
  if (view === 'events' || view === 'timeline') {
    const { getCrawlerEvents } =
      await import('@/modules/traffic/crawler-events');
    return respData(
      await getCrawlerEvents({
        ...paginationOf(searchParams),
        ...crawlerFiltersOf(searchParams),
        timeline: view === 'timeline',
      })
    );
  }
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
  const pagination = paginationOf(searchParams);
  if (searchParams.get('scope') !== 'crawlers') {
    return respData(
      await getTrafficSamples({
        ...pagination,
        trafficClass:
          (searchParams.get('trafficClass') as TrafficClass | null) ??
          undefined,
        search: searchParams.get('search') ?? undefined,
      })
    );
  }
  const result = await getTrafficSamples({
    ...pagination,
    scope: 'crawlers',
    ...crawlerFiltersOf(searchParams),
  });
  const data: CrawlerSamplesResponse = {
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
    asOf: result.asOf,
    items: result.items.map(
      ({ id, createdAt, botFamily, trafficClass, pathGroup, statusCode }) => ({
        id,
        createdAt,
        botFamily,
        trafficClass,
        pathGroup,
        statusCode,
      })
    ),
  };
  return respData(data);
}
