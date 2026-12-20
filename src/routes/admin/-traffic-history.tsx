import { useQuery } from '@tanstack/react-query';

import { ApiError, apiGet } from '@/lib/api-client';
import type { TrafficHistoryReport } from '@/lib/traffic-history';
import { m } from '@/paraglide/messages.js';

type Provider = TrafficHistoryReport['provider'];
type HistoryStatus =
  | Exclude<TrafficHistoryReport['status'], 'ok'>
  | 'loading'
  | 'denied'
  | 'signed_out';

export function useTrafficHistory(provider: Provider) {
  const query = useQuery({
    queryKey: [
      provider === 'ga4' ? 'admin-traffic-ga' : 'traffic-search-console',
      'history',
    ],
    queryFn: ({ signal }) =>
      apiGet<TrafficHistoryReport>(
        `/api/admin/analytics/traffic/google/history?provider=${provider}`,
        { signal, cache: 'no-store' }
      ),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const report = query.data;
  if (query.isPending) return { status: 'loading' } as const;
  if (query.isError) {
    return {
      status: trafficAccessStatus(query.error) ?? 'unavailable',
    } as const;
  }
  if (report?.provider !== provider) return { status: 'unavailable' } as const;
  if (report.status === 'ok' && !report.history.rows.length) {
    return { status: 'empty' } as const;
  }
  return report;
}

export function trafficAccessStatus(error: unknown) {
  if (!(error instanceof ApiError)) return;
  if (error.httpStatus === 401 || error.message === 'Unauthorized')
    return 'signed_out';
  if (error.httpStatus === 403 || error.message === 'Forbidden')
    return 'denied';
}

export function trafficAccessMessage(error: unknown) {
  const status = trafficAccessStatus(error);
  if (status === 'signed_out') return m['admin.traffic.history.signedOut']();
  if (status === 'denied') return m['admin.traffic.read_denied']();
}

const historyLabels = {
  loading: m['admin.traffic.loading'],
  not_configured: m['admin.traffic.history.notConfigured'],
  empty: m['admin.traffic.history.empty'],
  unavailable: m['admin.traffic.history.unavailable'],
  denied: m['admin.traffic.read_denied'],
  signed_out: m['admin.traffic.history.signedOut'],
} satisfies Record<HistoryStatus, () => string>;

export function TrafficHistoryNotice({
  title,
  status,
}: {
  title: string;
  status: HistoryStatus;
}) {
  return (
    <section
      className="min-w-0 space-y-1 rounded-lg border p-3 sm:p-4"
      aria-label={title}
    >
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-muted-foreground text-sm" role="status">
        {historyLabels[status]()}
      </p>
    </section>
  );
}
