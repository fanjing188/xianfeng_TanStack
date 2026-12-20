import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  beijingHour,
  readCrawlerActivity,
  roundIntervals,
  summarizeCrawlerActivity,
  type CrawlerActivityPageRequest,
  type CrawlerActivityScope,
} from '@/lib/crawler-activity';
import { isEventPath } from '@/lib/crawler-report';
import { revisit } from '@/lib/crawler-revisit';
import type { CrawlerEvent, CrawlerEventsResponse } from '@/lib/crawler-types';
import type { TrafficRange } from '@/lib/traffic-types';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { count, emptyValue, TrafficTable } from './-traffic-charts';

type Format = {
  time: (value: string) => string;
  status: (code: number) => string;
  proof: (proof: string) => string;
  duration: (value: number | null) => string;
};
const hourText = (hour: number) => String(hour).padStart(2, '0');
const hourIndexes = Array.from({ length: 24 }, (_, hour) => hour);

export function CrawlerActivity({
  range,
  scope,
  refresh,
  queryPrefix,
  readPage,
  isDenied,
  format,
  view,
  onOpenPage,
}: {
  range: TrafficRange;
  scope: CrawlerActivityScope;
  refresh: number;
  queryPrefix: string;
  readPage: (
    input: CrawlerActivityPageRequest,
    signal: AbortSignal
  ) => Promise<CrawlerEventsResponse>;
  isDenied: (error: unknown) => boolean;
  format: Format;
  view: 'heatmap' | 'revisits';
  onOpenPage: (path: string) => void;
}) {
  const query = useQuery({
    queryKey: [queryPrefix, 'crawler-activity', range, scope, refresh],
    queryFn: ({ signal }) =>
      readCrawlerActivity(
        range,
        scope,
        (input) => readPage(input, signal),
        signal
      ),
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = query.data;
  const retry = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void query.refetch()}
    >
      {m['admin.traffic.retry']()}
    </Button>
  );

  if (query.isFetching)
    return <p role="status">{m['admin.traffic.loading']()}</p>;
  if (query.isError)
    return (
      <div
        role="alert"
        className="text-destructive flex flex-wrap items-center gap-2 text-sm"
      >
        {isDenied(query.error)
          ? m['admin.traffic.read_denied']()
          : m['admin.traffic.load_error']()}
        {retry}
      </div>
    );
  if (!data) return null;
  if (data.state === 'disabled')
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {m['admin.traffic.crawler.events_disabled']()}
      </p>
    );

  const partial = {
    limited: m['admin.traffic.crawler.activity.limited'],
    changed: m['admin.traffic.crawler.activity.changed'],
    'page-error': m['admin.traffic.crawler.activity.page_error'],
  };
  return (
    <div className="text-muted-foreground min-w-0 space-y-3 text-sm">
      <p>{m['admin.traffic.crawler.activity.continuity']()}</p>
      <p>
        {m['admin.traffic.crawler.event_window']({
          since: format.time(data.since),
          asOf: format.time(data.asOf),
          started: format.time(data.startedAt),
        })}
      </p>
      {data.windowClipped && (
        <p>{m['admin.traffic.crawler.activity.clipped']()}</p>
      )}
      {data.hasReportedGap && (
        <p role="status">{m['admin.traffic.crawler.activity.gap']()}</p>
      )}
      {data.state !== 'complete' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md border p-2"
        >
          <p>{partial[data.state]()}</p>
          {data.state === 'page-error' && isDenied(data.error) && (
            <p>{m['admin.traffic.read_denied']()}</p>
          )}
          {data.state !== 'limited' && retry}
        </div>
      )}
      {(data.state === 'complete' || data.items.length > 0) && (
        <p>
          {m['admin.traffic.crawler.activity.loaded']({
            loaded: count(data.items.length),
            total: count(data.total),
          })}
        </p>
      )}
      {data.items.length ? (
        view === 'revisits' ? (
          <RevisitPreferences
            data={data}
            format={format}
            onOpenPage={onOpenPage}
          />
        ) : (
          <ActivityDetails data={data} format={format} />
        )
      ) : (
        data.state === 'complete' && (
          <p role="status">{m['admin.traffic.crawler.event_empty']()}</p>
        )
      )}
    </div>
  );
}

function RevisitPreferences({
  data,
  format,
  onOpenPage,
}: {
  data: Awaited<ReturnType<typeof readCrawlerActivity>>;
  format: Format;
  onOpenPage: (path: string) => void;
}) {
  const groups = new Map<string, CrawlerEvent[]>();
  for (const item of data.items) {
    const existing = groups.get(item.safePath);
    if (existing) existing.push(item);
    else groups.set(item.safePath, [item]);
  }
  const percent = new Intl.NumberFormat(getLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const complete = data.state === 'complete';
  return (
    <>
      <p>{m['admin.traffic.crawler.radar.revisit_basis']()}</p>
      <TrafficTable
        title={m['admin.traffic.crawler.radar.revisits']()}
        columns={[
          m['admin.traffic.crawler.path'](),
          m['admin.traffic.requests'](),
          '200 %',
          '304 %',
          m['admin.traffic.crawler.time'](),
          m['admin.geo.median'](),
          '4xx / 5xx',
        ]}
        rows={[...groups]
          .sort(
            ([pathA, a], [pathB, b]) =>
              b.length - a.length || pathA.localeCompare(pathB)
          )
          .map(([path, items]) => {
            const share = (code: number) =>
              complete
                ? percent.format(
                    items.filter((item) => item.statusCode === code).length /
                      items.length
                  )
                : emptyValue;
            const eligible = items.filter(
              (item) =>
                item.family === 'googlebot' &&
                item.proof === 'google_verified' &&
                item.method === 'GET' &&
                item.kind === 'page' &&
                item.hasQuery === 0 &&
                (item.statusCode === 304 ||
                  (item.statusCode === 200 && item.isHtml === 1))
            );
            return {
              key: path,
              cells: [
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto max-w-full p-0 font-mono wrap-anywhere whitespace-normal"
                  disabled={!isEventPath(path)}
                  onClick={() => onOpenPage(path)}
                >
                  {path}
                </Button>,
                count(items.length),
                share(200),
                share(304),
                <ObservedTime at={items[0].observedAt} format={format} />,
                complete && !data.hasReportedGap
                  ? format.duration(
                      revisit(
                        eligible.map((item) =>
                          new Date(item.observedAt).getTime()
                        ),
                        null
                      ).medianMs
                    )
                  : emptyValue,
                count(
                  items.filter(
                    (item) => item.statusCode >= 400 && item.statusCode < 600
                  ).length
                ),
              ],
            };
          })}
      />
    </>
  );
}

function ActivityDetails({
  data,
  format,
}: {
  data: Awaited<ReturnType<typeof readCrawlerActivity>>;
  format: Format;
}) {
  const [minutes, setMinutes] = useState<(typeof roundIntervals)[number]>(30);
  const [cell, setCell] = useState<{ family: string; hour: number }>();
  const rows = useMemo(
    () =>
      summarizeCrawlerActivity(
        data.items,
        {
          since: data.since,
          asOf: data.asOf,
          complete: data.state === 'complete',
        },
        minutes
      ),
    [data, minutes]
  );
  const max = Math.max(1, ...rows.map(({ hours }) => Math.max(...hours)));
  const rounds = rows
    .flatMap(({ family, rounds }) =>
      rounds
        .filter(
          ({ items }) =>
            !cell ||
            (family === cell.family &&
              items.some((item) => beijingHour(item) === cell.hour))
        )
        .map((round) => ({ ...round, family }))
    )
    .sort(
      (a, b) =>
        new Date(b.items[0].observedAt).getTime() -
        new Date(a.items[0].observedAt).getTime()
    );

  return (
    <>
      <CalendarHeatmap data={data} format={format} />
      <p>{m['admin.traffic.crawler.activity.basis']()}</p>
      <p>{m['admin.traffic.crawler.activity.cell_basis']()}</p>
      <div
        role="region"
        aria-label={m['admin.traffic.crawler.activity.title']()}
        tabIndex={0}
        className="w-full overflow-x-auto rounded-lg border"
      >
        <table
          aria-label={m['admin.traffic.crawler.activity.title']()}
          className="w-full border-separate border-spacing-1 text-center text-xs tabular-nums"
        >
          <thead>
            <tr>
              <th scope="col" className="px-2 text-start">
                {m['admin.traffic.bot_family']()}
              </th>
              {hourIndexes.map((hour) => (
                <th scope="col" className="min-w-10 px-1" key={hour}>
                  {hourText(hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ family, hours }) => (
              <tr key={family}>
                <th
                  scope="row"
                  className="text-foreground px-2 text-start font-mono"
                >
                  {family}
                </th>
                {hours.map((requests, hour) => (
                  <td key={hour} className="bg-muted/55 rounded-sm">
                    {requests > 0 ? (
                      <button
                        type="button"
                        className="text-foreground aria-pressed:ring-primary inline-flex min-h-8 w-full min-w-10 items-center justify-center rounded-sm px-1 font-semibold hover:underline aria-pressed:underline aria-pressed:ring-2 aria-pressed:ring-inset"
                        style={{
                          backgroundColor: `color-mix(in oklab, var(--primary) ${8 + Math.round((30 * requests) / max)}%, transparent)`,
                        }}
                        aria-label={m['admin.traffic.crawler.activity.cell']({
                          family,
                          hour: hourText(hour),
                          count: count(requests),
                        })}
                        aria-pressed={
                          cell?.family === family && cell.hour === hour
                        }
                        onClick={() =>
                          setCell(
                            cell?.family === family && cell.hour === hour
                              ? undefined
                              : { family, hour }
                          )
                        }
                      >
                        {count(requests)}
                      </button>
                    ) : (
                      emptyValue
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="text-foreground font-semibold">
        {m['admin.traffic.crawler.activity.rounds']()}
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">
          {m['admin.traffic.crawler.activity.interval']()}
          <select
            className="border-input bg-background text-foreground h-8 rounded-lg border px-2 text-sm"
            value={minutes}
            onChange={(event) => {
              const chosen = roundIntervals.find(
                (option) => String(option) === event.target.value
              );
              if (chosen) setMinutes(chosen);
            }}
          >
            {roundIntervals.map((interval) => (
              <option key={interval} value={interval}>
                {m['admin.traffic.crawler.activity.minutes']({
                  count: interval,
                })}
              </option>
            ))}
          </select>
        </label>
        {cell && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setCell(undefined)}
          >
            {m['admin.traffic.crawler.activity.clear_cell']()} · {cell.family} ·{' '}
            {hourText(cell.hour)}:00
          </Button>
        )}
      </div>
      <p>{m['admin.traffic.crawler.activity.round_basis']()}</p>
      <p>{m['admin.traffic.crawler.proof_method']()}</p>
      <ol
        role="list"
        aria-label={m['admin.traffic.crawler.activity.rounds']()}
        className="space-y-2"
        key={`${minutes}:${cell?.family}:${cell?.hour}`}
      >
        {rounds.map(({ family, items, openOlder, openNewer }) => (
          <li key={items[0].id}>
            <details className="rounded-lg border p-2">
              <summary className="cursor-pointer wrap-anywhere">
                <b className="text-foreground font-mono">{family}</b>
                {' · '}
                <ObservedTime at={items.at(-1)!.observedAt} format={format} />
                {' – '}
                <ObservedTime at={items[0].observedAt} format={format} />
                {' · '}
                {m['admin.traffic.crawler.activity.round_count']({
                  count: count(items.length),
                })}
                {openOlder && (
                  <> · {m['admin.traffic.crawler.activity.open_older']()}</>
                )}
                {openNewer && (
                  <> · {m['admin.traffic.crawler.activity.open_newer']()}</>
                )}
              </summary>
              <ol className="mt-2 divide-y">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2"
                  >
                    <ObservedTime at={item.observedAt} format={format} />
                    <span>{item.method}</span>
                    <span
                      className={
                        item.statusCode >= 400
                          ? 'text-destructive'
                          : 'text-foreground'
                      }
                    >
                      {format.status(item.statusCode)}
                    </span>
                    <span className="text-foreground min-w-0 font-mono wrap-anywhere">
                      {item.safePath}
                    </span>
                    <span>{format.proof(item.proof)}</span>
                    {item.kind === 'group' && (
                      <span>{m['admin.traffic.crawler.group_only']()}</span>
                    )}
                    {!!item.hasQuery && (
                      <span>{m['admin.traffic.crawler.had_query']()}</span>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          </li>
        ))}
      </ol>
    </>
  );
}

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
// Shift by UTC+08 before using UTC days so the browser's time zone is irrelevant.
const beijingDay = (ms: number) => Math.floor((ms + 8 * hourMs) / dayMs);

function CalendarHeatmap({
  data,
  format,
}: {
  data: Awaited<ReturnType<typeof readCrawlerActivity>>;
  format: Format;
}) {
  const [week, setWeek] = useState(0);
  const [selected, setSelected] = useState<number>();
  const first = beijingDay(Date.parse(data.since));
  const last = beijingDay(Date.parse(data.asOf) - 1) - week * 7;
  const days = Array.from(
    { length: Math.min(7, last - first + 1) },
    (_, i) => last - i
  );
  const buckets = new Map<number, CrawlerEvent[]>();
  let max = 1;
  for (const item of data.items) {
    const day = beijingDay(new Date(item.observedAt).getTime());
    if (day > last || day <= last - 7) continue;
    const hour = day * 24 + beijingHour(item);
    const items = buckets.get(hour);
    if (items) {
      items.push(item);
      max = Math.max(max, items.length);
    } else buckets.set(hour, [item]);
  }
  const requests = selected === undefined ? undefined : buckets.get(selected);
  const title = m['admin.traffic.crawler.radar.heatmap']();
  const requestsLabel = m['admin.traffic.crawler.radar.hour_requests']();
  function moveWeek(next: number) {
    setSelected(undefined);
    setWeek(next);
  }
  return (
    <section className="space-y-3">
      <p>{m['admin.traffic.crawler.radar.heat_basis']()}</p>
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="w-full overflow-x-auto rounded-lg border"
      >
        <table
          aria-label={title}
          className="w-full border-separate border-spacing-1 text-center text-xs tabular-nums"
        >
          <thead>
            <tr>
              <th scope="col" className="px-2 text-start">
                {m['admin.traffic.crawler.radar.heat_date']()}
              </th>
              {hourIndexes.map((hour) => (
                <th key={hour} scope="col" className="min-w-10">
                  {hourText(hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const date = new Date(day * dayMs).toISOString().slice(0, 10);
              return (
                <tr key={day}>
                  <th
                    scope="row"
                    className="text-foreground px-2 text-start whitespace-nowrap"
                  >
                    {date}
                  </th>
                  {hourIndexes.map((hour) => {
                    const key = day * 24 + hour;
                    const size = buckets.get(key)?.length;
                    return (
                      <td key={hour} className="bg-muted/55 rounded-sm">
                        {size ? (
                          <button
                            type="button"
                            className="text-foreground aria-pressed:ring-primary inline-flex min-h-8 w-full min-w-10 items-center justify-center rounded-sm px-1 font-semibold hover:underline aria-pressed:ring-2 aria-pressed:ring-inset"
                            aria-label={`${date} · ${hourText(hour)}:00 · ${count(size)}`}
                            aria-pressed={selected === key}
                            style={{
                              backgroundColor: `color-mix(in oklab, var(--primary) ${8 + Math.round((30 * size) / max)}%, transparent)`,
                            }}
                            onClick={() =>
                              setSelected(selected === key ? undefined : key)
                            }
                          >
                            {count(size)}
                          </button>
                        ) : (
                          emptyValue
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={week === 0}
          onClick={() => moveWeek(week - 1)}
        >
          {m['admin.traffic.crawler.radar.newer_week']()}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={last - 7 < first}
          onClick={() => moveWeek(week + 1)}
        >
          {m['admin.traffic.crawler.radar.earlier_week']()}
        </Button>
      </div>
      {requests && (
        <div className="rounded-lg border p-3" aria-live="polite">
          <h3 className="text-foreground font-semibold">{requestsLabel}</h3>
          <ol role="list" aria-label={requestsLabel} className="divide-y">
            {requests.map((item) => (
              <li key={item.id} className="flex flex-wrap gap-x-3 gap-y-1 py-2">
                <ObservedTime at={item.observedAt} format={format} />
                <span>{item.family}</span>
                <span>{item.method}</span>
                <span className="text-foreground min-w-0 font-mono wrap-anywhere">
                  {item.safePath}
                </span>
                <span>{format.status(item.statusCode)}</span>
                <span>{format.proof(item.proof)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function ObservedTime({ at, format }: { at: string; format: Format }) {
  return (
    <time dateTime={new Date(at).toISOString()} className="tabular-nums">
      {format.time(at)}
    </time>
  );
}
