import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiGet } from '@/lib/api-client';
import { edgeAgents, type EdgeReport } from '@/lib/geo-edge';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { trafficAccessMessage } from './-traffic-history';

export function GeoEdge() {
  const [family, setFamily] = useState(edgeAgents[0].toLowerCase());
  const query = useQuery({
    queryKey: ['geo-edge', family],
    retry: false,
    queryFn: ({ signal }) =>
      apiGet<EdgeReport>(
        '/api/admin/analytics/traffic/bots?' +
          new URLSearchParams({ view: 'edge', family }),
        { signal }
      ),
  });
  const data = query.isError ? undefined : query.data;
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm">
      <h3 className="font-semibold">{m['admin.geoEdge.title']()}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="bg-background h-9 rounded-lg border px-2"
          aria-label={m['admin.geoEdge.agent']()}
          value={family}
          onChange={(e) => setFamily(e.target.value)}
        >
          {edgeAgents.map((name) => (
            <option key={name} value={name.toLowerCase()}>
              {name}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          disabled={query.isFetching}
          className="ml-auto"
          onClick={() => void query.refetch()}
        >
          {m['admin.analytics.refresh']()}
        </Button>
      </div>
      <div
        aria-live="polite"
        aria-busy={query.isFetching}
        className="space-y-2"
      >
        {query.isFetching && !data && (
          <p role="status">{m['admin.traffic.loading']()}</p>
        )}
        {(query.isError || data?.state === 'unavailable') && (
          <p role="alert">
            {trafficAccessMessage(query.error) ??
              m['admin.geoEdge.unavailable']()}
          </p>
        )}
        {data?.state === 'off' && <p>{m['admin.geoEdge.off']()}</p>}
        {data?.state === 'partial' && <p>{m['admin.geoEdge.partial']()}</p>}
        {data && (data.state === 'ready' || data.state === 'partial') && (
          <>
            <p className="text-muted-foreground text-xs wrap-anywhere">
              {data.since} – {data.until} · UTC
            </p>
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {[
                [m['admin.geoEdge.requests'](), data.requests],
                [m['admin.geoEdge.hits'](), data.hits],
                ['HTTP 403 / 429', data.denied],
                [m['admin.geoEdge.blocks'](), data.blocks],
                [m['admin.geoEdge.challenges'](), data.challenges],
              ].map(([label, value]) => (
                <div className="bg-muted/40 rounded-lg p-3" key={label}>
                  <dt className="text-muted-foreground text-xs">{label}</dt>
                  <dd className="mt-1 text-lg font-medium tabular-nums">
                    {value ?? '—'}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </section>
  );
}
