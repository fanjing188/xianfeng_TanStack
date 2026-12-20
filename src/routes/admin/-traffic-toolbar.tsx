import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { m } from '@/paraglide/messages.js';

import { trafficDate } from './-traffic-charts';

export const toolbarRow =
  'flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2';
export const toolbarControls =
  'flex max-w-full min-w-0 flex-wrap items-center gap-1.5';
export const toolbarSelect =
  'border-input bg-background h-8 max-w-full min-w-0 rounded-lg border px-2 text-sm';

export function TrafficToolRow({
  navigation,
  after,
  children,
}: {
  navigation: ReactNode;
  after?: ReactNode;
  children: (target: HTMLDivElement | null) => ReactNode;
}) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div data-traffic-context-toolbar className={toolbarRow}>
        {navigation}
        <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
          <div ref={setTarget} className="contents" />
          {after}
        </div>
      </div>
      {children(target)}
    </>
  );
}

export function TrafficToolControls({
  target,
  children,
}: {
  target?: HTMLElement | null;
  children: ReactNode;
}) {
  if (target === null) return null;
  return target ? createPortal(children, target) : children;
}

export function TrafficPeriod({
  since,
  compact = false,
}: {
  since?: string;
  compact?: boolean;
}) {
  if (!since) return null;
  return (
    <span
      data-period
      title={
        compact
          ? `${m['admin.traffic.shell.since']()} ${trafficDate(since)} UTC`
          : undefined
      }
      className={`text-muted-foreground bg-muted/60 inline-flex max-w-full gap-x-1 rounded px-2 py-1 text-xs tabular-nums ${compact ? 'shrink-0 whitespace-nowrap' : 'flex-wrap'}`}
    >
      {compact ? (
        <span className="sr-only sm:not-sr-only">
          {m['admin.traffic.shell.since']()}
        </span>
      ) : (
        m['admin.traffic.shell.since']()
      )}
      <time dateTime={since}>
        {compact ? since.slice(0, 10) : trafficDate(since)}
      </time>{' '}
      UTC
    </span>
  );
}
