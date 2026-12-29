import { useId, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Globe,
  Monitor,
  Smartphone,
  Tablet,
} from 'lucide-react';

import { channelKeys, sourceInfo, type Channel } from '@/lib/traffic-channels';
import type { DeviceType, TrafficOverviewResponse } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

import { count, EmptyTraffic, emptyValue, ratio } from './-traffic-charts';
import { PublicPageLink } from './-traffic-pages';
import { channelLabels, SourceName } from './-traffic-source';

const linkClass =
  'text-primary inline-flex min-h-10 items-center gap-1 text-left text-xs font-medium hover:underline';
const titleClass = 'text-base font-semibold';

function PopularPages({
  data,
  choose,
  allPages,
}: {
  data: TrafficOverviewResponse;
  choose: (path: string) => void;
  allPages: () => void;
}) {
  const title = useId();
  const rows = [...data.topPages]
    .sort((a, b) => b.requests - a.requests)
    .slice(0, 8);
  const headings = [
    m['admin.traffic.reports.name'](),
    m['admin.traffic.requests'](),
    m['admin.traffic.v11.share'](),
    m['admin.traffic.humans'](),
    m['admin.traffic.engagement_rate'](),
  ];
  return (
    <section aria-labelledby={title} className="min-w-0">
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0">
          <h2 className={titleClass} id={title}>
            {m['admin.traffic.v11.pages']()}
          </h2>
          <button type="button" className={linkClass} onClick={allPages}>
            {m['admin.traffic.v11.allPages']()}{' '}
            <ArrowRight aria-hidden size={14} />
          </button>
        </CardHeader>
        <CardContent>
          {!rows.length ? (
            <EmptyTraffic />
          ) : (
            <>
              <table
                className="w-full table-fixed text-left text-xs tabular-nums sm:text-sm"
                aria-labelledby={title}
              >
                <thead className="bg-muted/55 text-muted-foreground text-[11px] leading-tight sm:text-xs">
                  <tr>
                    {headings.map((heading, i) => (
                      <th
                        key={heading}
                        scope="col"
                        className={
                          i === 0
                            ? 'w-[36%] px-1.5 py-2 font-medium'
                            : 'w-[16%] px-1 py-2 text-right font-medium'
                        }
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {rows.map(
                    ({ pathGroup, requests, humanTotal, humanEngaged }) => {
                      return (
                        <tr key={pathGroup} className="hover:bg-muted/40 h-11">
                          <td className="px-1.5 py-0 [&_button]:h-10">
                            <PublicPageLink
                              path={pathGroup}
                              onOpen={() => choose(pathGroup)}
                            />
                          </td>
                          {[
                            count(requests),
                            ratio(requests, data.totals.requests),
                            count(humanTotal),
                            ratio(humanEngaged, humanTotal),
                          ].map((value, i) => (
                            <td
                              key={headings[i + 1]}
                              className="px-1 py-1 text-right wrap-anywhere"
                            >
                              {value}
                            </td>
                          ))}
                        </tr>
                      );
                    }
                  )}
                </tbody>
              </table>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

const deviceInfo = {
  desktop: [m['admin.traffic.device.desktop'], Monitor],
  mobile: [m['admin.traffic.device.mobile'], Smartphone],
  tablet: [m['admin.traffic.device.tablet'], Tablet],
  bot: [m['admin.traffic.device.bot'], Monitor],
  unknown: [m['admin.traffic.device.unknown'], Monitor],
} satisfies Record<DeviceType, readonly [() => string, typeof Monitor]>;

const breakdownModes = ['source', 'region', 'device'] as const;
type BreakdownMode = (typeof breakdownModes)[number];

function HumanBreakdown({
  data,
  openSources,
}: {
  data: TrafficOverviewResponse;
  openSources: (channel?: Channel) => void;
}) {
  const titleId = useId();
  const [mode, setMode] = useState<BreakdownMode>('device');
  const titles = {
    source: m['admin.traffic.v11.humanSources'](),
    region: m['admin.traffic.countries'](),
    device: m['admin.traffic.devices'](),
  };
  const modeLabels = {
    source: m['admin.traffic.source'](),
    region: m['admin.traffic.v11.region'](),
    device: m['admin.traffic.device'](),
  };
  const humanTotal = data.totals.humanTotal;
  const byHuman = (a: { humanTotal: number }, b: { humanTotal: number }) =>
    b.humanTotal - a.humanTotal;
  const regions = new Intl.DisplayNames(getLocale(), {
    type: 'region',
    fallback: 'none',
  });
  const rows: {
    key: string;
    label: ReactNode;
    value: number;
    channel?: Channel;
  }[] =
    mode === 'source'
      ? channelKeys.flatMap((channel) => {
          const sources = data.topSources
            .filter(
              (row) =>
                row.humanTotal > 0 &&
                sourceInfo(row.sourceHost).channel === channel
            )
            .sort(byHuman);
          if (!sources.length) return [];
          const example = sources[0].sourceHost;
          return [
            {
              key: channel,
              channel,
              label: (
                <>
                  <span
                    className="shrink-0 font-medium whitespace-nowrap"
                    title={
                      channel === 'unknown'
                        ? m['admin.traffic.direct_hint']()
                        : undefined
                    }
                  >
                    {channelLabels[channel]()}
                  </span>
                  {channel !== 'unknown' && channel !== 'internal' && (
                    <span className="text-muted-foreground min-w-0 text-[11px]">
                      <SourceName host={example} />
                    </span>
                  )}
                </>
              ),
              value: sources.reduce((total, row) => total + row.humanTotal, 0),
            },
          ];
        })
      : mode === 'region'
        ? [...data.topCountries]
            .filter((row) => row.humanTotal > 0)
            .sort(byHuman)
            .slice(0, 5)
            .map((row) => ({
              key: row.country,
              label: (
                <>
                  <Globe
                    aria-hidden
                    size={14}
                    className="text-muted-foreground shrink-0"
                  />
                  {(/^[A-Z]{2}$/.test(row.country)
                    ? regions.of(row.country)
                    : null) ||
                    row.country ||
                    emptyValue}
                </>
              ),
              value: row.humanTotal,
            }))
        : [...data.devices]
            .filter((row) => row.humanTotal > 0)
            .map((row) => {
              const [label, Icon] = deviceInfo[row.deviceType];
              return {
                key: row.deviceType,
                label: (
                  <>
                    <Icon
                      aria-hidden
                      size={14}
                      className="text-muted-foreground shrink-0"
                    />
                    {label()}
                  </>
                ),
                value: row.humanTotal,
              };
            });

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <Card size="sm">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <h2 id={titleId} className={titleClass}>
            {titles[mode]}
          </h2>
          <div className="bg-muted inline-flex max-w-full flex-wrap gap-0.5 rounded-lg p-0.5">
            {breakdownModes.map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={item === mode ? 'outline' : 'ghost'}
                aria-pressed={item === mode}
                onClick={() => setMode(item)}
              >
                {modeLabels[item]}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {rows.length ? (
            <ul className="divide-y">
              {rows
                .sort((a, b) => b.value - a.value)
                .map(({ key, label, value, channel }) => {
                  const heading = (
                    <>
                      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                        {label}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-right tabular-nums">
                        <strong>{ratio(value, humanTotal)}</strong>
                        {channel && (
                          <ChevronRight
                            aria-hidden
                            size={14}
                            className="text-muted-foreground"
                          />
                        )}
                      </span>
                    </>
                  );
                  const classes =
                    'flex h-11 w-full items-center justify-between gap-2 text-left text-xs sm:text-sm';
                  return (
                    <li key={key}>
                      {channel ? (
                        <button
                          type="button"
                          className={`${classes} hover:text-primary min-h-10 rounded-sm`}
                          onClick={() => openSources(channel)}
                        >
                          {heading}
                        </button>
                      ) : (
                        <div className={classes}>{heading}</div>
                      )}
                      <div
                        aria-hidden
                        className="bg-muted h-1 overflow-hidden rounded-full"
                      >
                        <div
                          className="h-full rounded-full bg-sky-600/70 dark:bg-sky-400/70"
                          style={{
                            width: `${humanTotal ? Math.min(100, (100 * value) / humanTotal) : 0}%`,
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
            </ul>
          ) : (
            <EmptyTraffic />
          )}
          {mode === 'source' && (
            <button
              type="button"
              className={linkClass}
              onClick={() => openSources()}
            >
              {m['admin.traffic.v11.allSources']()}{' '}
              <ArrowRight aria-hidden size={14} />
            </button>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

export function TrafficOverview({
  data,
  choose,
  allPages,
  openSources,
}: {
  data: TrafficOverviewResponse;
  choose: (path: string) => void;
  allPages: () => void;
  openSources: (channel?: Channel) => void;
}) {
  return (
    <div className="@container min-w-0 space-y-4">
      <div
        data-traffic-breakdowns
        className="grid min-w-0 items-start gap-4 @min-[54rem]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"
      >
        <PopularPages data={data} choose={choose} allPages={allPages} />
        <HumanBreakdown data={data} openSources={openSources} />
      </div>
    </div>
  );
}
