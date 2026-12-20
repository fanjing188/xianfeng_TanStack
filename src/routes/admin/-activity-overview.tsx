import { useState, type ReactNode } from 'react';

import { useCurrentLocale } from '@/core/i18n/navigation';
import { Button } from '@/components/ui/button';

import { beijingTime, v5 } from './-activity-risk';
import { StatusBadge } from './-activity-ui';
import { dollars } from './-guest-shared';

type Week = { day: string; credits: number }[];
type GuestWeek = {
  day: string;
  attempts: number;
  spent: number;
  success: number;
}[];
export type OverviewRow = {
  id: string;
  name: string;
  kind: string;
  typeLabel: string;
  archived: boolean;
  period: string;
  end?: string;
  state: string;
  dailyQuota?: string;
  progress?: ReactNode;
};
const series = ['credits', 'spent', 'success'] as const;
export function ActivityOverview({
  rewards,
  security,
  visitors,
  packs,
  rows,
  open,
  list,
  records,
  status,
}: {
  rewards?: Week;
  security?: ReactNode;
  visitors?: GuestWeek;
  packs?: { spent: number; held: number };
  rows: OverviewRow[];
  open: (id: string) => void;
  list: () => void;
  records?: () => void;
  status: (state: string) => string;
}) {
  const locale = useCurrentLocale();
  const [chart, setChart] = useState<(typeof series)[number]>('credits');
  const [index, setIndex] = useState(6);
  const tabs = series.filter((k) => (k === 'credits' ? rewards : visitors));
  const kind = tabs.includes(chart) ? chart : tabs[0];
  const current = kind === 'credits' ? rewards : visitors;
  const today = visitors?.at(-1);
  const credits = rewards?.at(-1)?.credits;
  const values = (current ?? []).map((item) => ({
    day: item.day,
    value: kind && kind in item ? Number(item[kind as keyof typeof item]) : 0,
  }));
  const max = Math.max(1, ...values.map(({ value }) => value));
  const money = (value: number) =>
    kind === 'spent' ? dollars(value) : value.toLocaleString(locale);
  const selected = values[index];
  const metrics: [string, string, string?][] = [
    ...(rewards
      ? [
          [
            'todayCredits',
            credits === undefined ? '—' : credits.toLocaleString(locale),
          ] as [string, string],
        ]
      : []),
    ...(today
      ? ([
          ['todaySpend', dollars(today.spent), v5('settledOnly')],
          [
            'todaySuccess',
            today.attempts
              ? ((100 * today.success) / today.attempts).toFixed(1) + '%'
              : '—',
            `${today.success} / ${today.attempts}`,
          ],
        ] as [string, string, string][])
      : []),
    ...(packs
      ? [
          [
            'packIssued',
            packs.spent.toLocaleString(locale),
            `${v5('reserved')} ${packs.held.toLocaleString(locale)}`,
          ] as [string, string, string],
        ]
      : []),
  ];
  const live = rows.filter((row) => !row.archived && row.state !== 'draft');
  const deadlines = live
    .filter(
      (row) =>
        !!row.end &&
        ['active', 'enabled', 'scheduled', 'cap', 'day'].includes(row.state)
    )
    .sort((a, b) => Date.parse(a.end!) - Date.parse(b.end!))
    .slice(0, 3);
  const quota = live.filter((row) => row.progress);
  return (
    <section className="space-y-4" aria-label={v5('summary')}>
      {security}
      {metrics.length > 0 && (
        <dl className="bg-card grid grid-cols-2 divide-x rounded-xl border sm:grid-cols-4">
          {metrics.map(([key, value, note]) => (
            <div key={key} className="min-w-0 p-3 sm:px-4">
              <dt className="text-muted-foreground text-xs">
                <span className="block">
                  {v5(key === 'packIssued' ? 'totalMetrics' : 'todayMetrics')}
                </span>
                {v5(key)}
              </dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
              {note && (
                <dd className="text-muted-foreground text-xs">{note}</dd>
              )}
            </div>
          ))}
        </dl>
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <section className="bg-card min-w-0 rounded-xl border p-3 sm:p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{v5('trend')}</h2>
            <div className="bg-muted flex min-w-0 flex-wrap gap-1 rounded-lg p-1">
              {tabs.map((k) => (
                <Button
                  size="xs"
                  variant={kind === k ? 'secondary' : 'ghost'}
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setChart(k);
                    setIndex(6);
                  }}
                >
                  {v5(k)}
                </Button>
              ))}
            </div>
          </header>
          {selected && kind ? (
            <>
              <p
                className="text-muted-foreground my-2 text-sm"
                aria-live="polite"
              >
                {selected.day} ·{' '}
                <strong className="text-foreground">
                  {v5(kind)} {money(selected.value)}
                </strong>{' '}
                · {v5('beijing')}
              </p>
              <div className="grid h-36 grid-cols-7 gap-1.5 border-b bg-[repeating-linear-gradient(to_top,transparent_0px,transparent_34px,var(--border)_35px,transparent_36px)] sm:h-44">
                {values.map(({ day, value }, i) => (
                  <button
                    type="button"
                    key={day}
                    className="hover:bg-muted flex min-w-0 flex-col items-center justify-end gap-1 text-xs"
                    aria-pressed={index === i}
                    aria-label={`${day} ${v5(kind)} ${money(value)}`}
                    onClick={() => setIndex(i)}
                  >
                    <span className="max-w-full truncate tabular-nums">
                      {money(value)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={
                        'w-1/2 rounded-t-sm ' +
                        (i === index ? 'bg-emerald-700' : 'bg-emerald-500/45')
                      }
                      style={{ height: `${Math.max(2, (76 * value) / max)}%` }}
                    />
                  </button>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="text-muted-foreground grid grid-cols-7 py-1 text-center text-[10px] sm:text-xs"
              >
                {values.map(({ day }) => (
                  <span key={day}>{day.slice(5)}</span>
                ))}
              </div>
            </>
          ) : (
            <p className="text-muted-foreground py-8 text-sm">{v5('empty')}</p>
          )}
        </section>
        <section className="bg-card min-w-0 divide-y rounded-xl border px-4">
          <header className="flex flex-wrap items-center justify-between gap-1 py-3">
            <h2 className="font-semibold">{v5('calendar')}</h2>
            <Button size="sm" variant="ghost" onClick={list}>
              {v5('manageActivities')} ›
            </Button>
          </header>
          <dl className="divide-y text-sm">
            {(
              [
                ['ongoing', false],
                ['limited', true],
              ] as const
            ).map(([key, limited]) => (
              <div key={key} className="flex justify-between py-3">
                <dt>{v5(key)}</dt>
                <dd>{live.filter((item) => !!item.end === limited).length}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-2 py-3">
            <h3 className="text-sm font-medium">{v5('deadlines')}</h3>
            {deadlines.length ? (
              deadlines.map((row) => (
                <div
                  key={row.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <button
                    type="button"
                    onClick={() => open(row.id)}
                    className="decoration-muted-foreground/50 min-w-0 text-left font-medium break-words underline"
                  >
                    {row.name}
                  </button>
                  <time className="text-muted-foreground text-xs">
                    {beijingTime(row.end!, locale)}
                  </time>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground text-sm">{v5('empty')}</p>
            )}
          </div>
        </section>
      </div>
      <section className="bg-card min-w-0 divide-y rounded-xl border">
        <header className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4">
          <h2 className="font-semibold">{v5('quotas')}</h2>
          {records && (
            <Button size="sm" variant="ghost" onClick={records}>
              {v5('viewRecords')} ›
            </Button>
          )}
        </header>
        {quota.length ? (
          quota.map((row) => (
            <button
              type="button"
              key={row.id}
              onClick={() => open(row.id)}
              className="hover:bg-muted/45 grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-2 p-3 text-left text-sm sm:grid-cols-[minmax(0,1fr)_6rem_minmax(7rem,.6fr)_minmax(0,1fr)] sm:items-center sm:px-4"
            >
              <strong className="min-w-0 break-words">
                {row.name}
                <small className="text-muted-foreground block font-normal">
                  {row.typeLabel}
                </small>
              </strong>
              <StatusBadge state={row.state} label={status(row.state)} />
              <span className="text-muted-foreground text-xs">
                {row.dailyQuota ?? '—'}
              </span>
              <div className="col-span-2 sm:col-span-1">{row.progress}</div>
            </button>
          ))
        ) : (
          <p className="text-muted-foreground p-4 text-sm">{v5('empty')}</p>
        )}
      </section>
    </section>
  );
}
