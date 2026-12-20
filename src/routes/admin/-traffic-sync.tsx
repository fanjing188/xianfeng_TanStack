import { CalendarClock, History, RefreshCw } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import type { GoogleTrafficProvider } from './-traffic-google-form';

export type SyncStatus = {
  hours: number;
  lastSuccess: number | null;
  nextRun: number | null;
  state: 'idle' | 'running' | 'success' | 'partial' | 'error';
  lastAttempt: number | null;
};

const frequencies = [0, 1, 6, 12, 24] as const;
type Frequency = (typeof frequencies)[number];
export type SyncAction = { provider: GoogleTrafficProvider } & (
  | { action: 'sync' | 'backfill' }
  | { action: 'schedule'; hours: Frequency }
);

const frequencyLabels = {
  0: m['admin.traffic.connections.sync.off'],
  1: m['admin.traffic.connections.sync.everyHour'],
  6: m['admin.traffic.connections.sync.every6Hours'],
  12: m['admin.traffic.connections.sync.every12Hours'],
  24: m['admin.traffic.connections.sync.every24Hours'],
} satisfies Record<Frequency, () => string>;

const labels = {
  idle: m['admin.traffic.connections.sync.idle'],
  running: m['admin.traffic.connections.sync.running'],
  success: m['admin.traffic.connections.sync.success'],
  partial: m['admin.traffic.connections.sync.partial'],
  error: m['admin.traffic.connections.sync.error'],
} satisfies Record<SyncStatus['state'], () => string>;

function DateValue({ value }: { value: number | null }) {
  if (value == null) return <>{m['admin.traffic.connections.sync.noTime']()}</>;
  const date = new Date(value);
  return (
    <time dateTime={date.toISOString()}>
      {date.toLocaleString(getLocale(), {
        dateStyle: 'medium',
        timeStyle: 'short',
      })}
    </time>
  );
}

export function TrafficSync({
  status,
  canSync,
  disabled,
  pending,
  error,
  onSync,
  onSchedule,
  onBackfill,
}: {
  status?: SyncStatus;
  canSync: boolean;
  disabled: boolean;
  pending: boolean;
  error?: string;
  onSync: () => void;
  onSchedule: (hours: Frequency) => void;
  onBackfill: () => void;
}) {
  const state = pending ? 'running' : status?.state;
  const locked = disabled || state === 'running';
  return (
    <div className="border-border/70 mt-3 space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {m['admin.traffic.connections.sync.title']()}
        </span>
        <span
          role="status"
          className={
            state === 'error'
              ? 'text-destructive text-xs'
              : 'text-muted-foreground text-xs'
          }
        >
          {state
            ? labels[state]()
            : m['admin.traffic.connections.sync.unavailable']()}
        </span>
      </div>
      {status && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
          <dt className="text-muted-foreground">
            {m['admin.traffic.connections.sync.lastSuccess']()}
          </dt>
          <dd>
            <DateValue value={status.lastSuccess} />
          </dd>
          <dt className="text-muted-foreground">
            {m['admin.traffic.connections.sync.lastAttempt']()}
          </dt>
          <dd>
            <DateValue value={status.lastAttempt} />
          </dd>
          <dt className="text-muted-foreground">
            {m['admin.traffic.connections.sync.nextRun']()}
          </dt>
          <dd>
            <DateValue value={status.nextRun} />
          </dd>
        </dl>
      )}
      {canSync && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={locked} onClick={onSync}>
            <RefreshCw aria-hidden="true" />
            {m['admin.traffic.connections.sync.now']()}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={onBackfill}
          >
            <History aria-hidden="true" />
            {m['admin.traffic.connections.sync.backfill']()}
          </Button>
        </div>
      )}
      {canSync && status && (
        <label className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
          <span className="text-muted-foreground inline-flex items-center gap-1.5">
            <CalendarClock aria-hidden="true" className="size-3.5" />
            {m['admin.traffic.connections.sync.frequency']()}
          </span>
          <select
            className="border-input bg-background focus-visible:ring-ring h-8 max-w-full rounded-md border px-2 text-sm focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
            value={status.hours}
            disabled={locked}
            onChange={(event) => {
              const hours = frequencies.find(
                (candidate) => String(candidate) === event.target.value
              );
              if (hours !== undefined && hours !== status.hours)
                onSchedule(hours);
            }}
          >
            {frequencies.map((hours) => (
              <option key={hours} value={hours}>
                {frequencyLabels[hours]()}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
