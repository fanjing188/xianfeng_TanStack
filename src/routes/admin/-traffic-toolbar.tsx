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

export const rangeLabels = {
  today: m['admin.traffic.today'],
  '24h': m['admin.analytics.range_24h'],
  '7d': m['admin.analytics.range_7d'],
  '30d': m['admin.analytics.range_30d'],
};

export function TrafficPeriod({ since }: { since?: string }) {
  if (!since) return null;
  return (
    <span
      data-period
      className="text-muted-foreground inline-flex max-w-full flex-wrap gap-x-1 text-xs tabular-nums"
    >
      {m['admin.traffic.shell.since']()}
      <time dateTime={since}>{trafficDate(since)}</time> UTC
    </span>
  );
}
