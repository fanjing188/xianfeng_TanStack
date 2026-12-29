import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import type { GaSection, GaSessionSource } from '../src/lib/traffic-ga';
import { m } from '../src/paraglide/messages.js';
import { TrafficConnections } from '../src/routes/admin/-traffic-connections';
import { TrafficGa } from '../src/routes/admin/-traffic-ga';
import {
  TrafficSearch,
  TrafficSearchOverview,
} from '../src/routes/admin/-traffic-search';
import { TodayComparison } from '../src/routes/admin/-traffic-today';
import { Route as trafficRoute } from '../src/routes/admin/traffic';

function renderReport(view: ReactNode, cache: [string[], unknown][]) {
  const client = new QueryClient();
  for (const [key, data] of cache) client.setQueryData(key, data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>{view}</QueryClientProvider>
  );
}

test('the traffic center shows five top-level reports', () => {
  const TrafficPage = trafficRoute.options.component!;
  const html = renderReport(<TrafficPage />, []);
  assert.equal((html.match(/role="tab"/g) ?? []).length, 5);
  for (const label of [
    m['admin.traffic.shell.overview'](),
    m['admin.traffic.shell.pages'](),
    m['admin.traffic.shell.search'](),
    m['admin.traffic.shell.crawlers'](),
    m['admin.traffic.shell.conversion'](),
  ]) {
    assert.ok(html.includes(label.replaceAll('&', '&amp;')), label);
  }
});

test('a missing Google handler or an older first-party endpoint renders an unavailable search report', () => {
  const earlierOverview = { totals: { requests: 42 } };
  const summary = renderReport(<TrafficSearchOverview />, [
    [['traffic-search-console', 'summary'], earlierOverview],
  ]);
  const page = renderReport(<TrafficSearch path="/pricing" />, [
    [['traffic-search-console', '/pricing'], earlierOverview],
  ]);

  for (const html of [summary, page]) {
    assert.ok(html.includes(m['admin.traffic.search.unavailable']()));
    assert.ok(html.includes(m['admin.traffic.search.retry']()));
    assert.ok(!html.includes('>42<'));
  }
});

test('a GA4 session report accepts the provider session section alone', () => {
  const sessions: GaSection<GaSessionSource> = {
    status: 'ready',
    rows: [
      {
        source: 'search.example.test',
        medium: 'referral',
        landing: '/pricing',
        sessions: 12,
      },
    ],
  };
  const html = renderReport(<TrafficGa range="7d" group="/pricing" />, [
    [
      ['admin-traffic-ga', '7d', '/pricing'],
      { status: 'ready', range: '7d', group: '/pricing', sessions },
    ],
  ]);

  assert.ok(html.includes('search.example.test'));
  assert.ok(html.includes('/pricing'));
  assert.ok(html.includes('>12<'));
});

test('a GA4 API without a Google report never displays first-party counts as sessions', () => {
  const html = renderReport(<TrafficGa range="7d" group="/pricing" />, [
    [['admin-traffic-ga', '7d', '/pricing'], { totals: { requests: 42 } }],
  ]);

  assert.ok(html.includes(m['admin.traffic.ga.connectionUnavailable']()));
  assert.ok(!html.includes('>42<'));
});

test('read-only Google connection status does not render management controls', () => {
  const html = renderReport(<TrafficConnections />, [
    [
      ['traffic-google-connections'],
      {
        gsc: 'connected',
        ga4: 'ready',
        canManage: false,
        canConfigure: false,
        canSync: false,
      },
    ],
  ]);
  assert.ok(html.includes(m['admin.traffic.connections.connected']()));
  assert.ok(!html.includes(m['admin.traffic.connections.disconnectGsc']()));
  assert.ok(!html.includes(m['admin.traffic.connections.connectGa4']()));
  assert.ok(!html.includes(m['admin.traffic.connections.sync.now']()));
});

test('today never reuses the previous complete GA4 day', () => {
  const html = renderReport(<TrafficGa range="today" group="/pricing" />, [
    [
      ['admin-traffic-ga', '24h', '/pricing'],
      {
        status: 'ready',
        sessions: {
          status: 'ready',
          rows: [{ source: 'old.example', sessions: 42 }],
        },
      },
    ],
  ]);
  assert.ok(html.includes(m['admin.traffic.todayGa']()));
  assert.ok(!html.includes('old.example'));
});

test('today comparison omits gaps, zero baselines and the ongoing hour from changes and peaks', () => {
  const previous = {
    humanEngaged: 2,
    humanPassive: 0,
    botSearch: 0,
    botAi: 0,
    botPreview: 0,
    botAutomated: 0,
    suspectedBot: 0,
  };
  const series = [4, 999].map((humanEngaged, index) => ({
    ...previous,
    humanEngaged,
    bucket: '2026-12-20T0' + index + ':00:00.000Z',
  }));
  const data = {
    series,
    todayComparison: {
      hours: 1,
      currentHours: 1,
      previousHours: 1,
      previousHumans: { '00': 2 },
      previous,
    },
  };
  const complete = renderReport(<TodayComparison data={data} />, []);
  assert.ok(complete.includes('+100%'));
  assert.ok(complete.includes('—'));
  assert.ok(
    complete.includes(
      m['admin.traffic.todayPeakTime']({ hour: '00:00', value: '4' })
    )
  );
  assert.doesNotMatch(complete, /999|Infinity|NaN/);
  data.todayComparison.previousHours = 0;
  const gap = renderReport(<TodayComparison data={data} />, []);
  assert.ok(
    gap.includes(
      m['admin.traffic.todayGap']({ current: 1, previous: 0, hours: 1 })
    )
  );
  assert.ok(!gap.includes('+100%'));
  data.todayComparison.hours = 0;
  assert.ok(
    renderReport(<TodayComparison data={data} />, []).includes(
      m['admin.traffic.todayWait']()
    )
  );
});
