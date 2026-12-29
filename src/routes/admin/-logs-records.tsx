import { type RefObject } from 'react';
import { X } from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
} from '@/components/ui/sheet';

import { levelName, type LogLevel } from './-logs-filters';
import {
  taskCodeLabel,
  TaskStatusBadge,
  taskStatuses,
  taskTypeLabel,
} from './-task-shared';

export const categories = [
  'sync',
  'scheduled',
  'exception',
  'audit',
  'other',
] as const;
export type LogCategory = (typeof categories)[number];

export const categoryName = {
  sync: () => tDynamic('admin.logs.category.sync'),
  scheduled: () => tDynamic('admin.logs.category.scheduled'),
  exception: () => tDynamic('admin.logs.category.exception'),
  audit: () => tDynamic('admin.logs.category.audit'),
  other: () => tDynamic('admin.logs.category.other'),
};

export interface LogItem {
  id: string;
  category: LogCategory;
  level: LogLevel;
  source: string;
  actor: string | null;
  event: string;
  code: string | null;
  createdAt: number;
  durationMs: number | null;
  reference: string | null;
  steps?: { stage: string; status: string; createdAt: number }[];
  trigger?: string | null;
}

const levelStyle = {
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
  error: 'bg-destructive/10 text-destructive',
  pending: 'bg-muted text-muted-foreground',
};

function LevelBadge({
  level,
  partial = false,
}: {
  level: LogLevel;
  partial?: boolean;
}) {
  return (
    <Badge
      variant="secondary"
      className={levelStyle[partial ? 'warning' : level]}
    >
      {partial ? m['admin.logs.partial']() : levelName[level]()}
    </Badge>
  );
}

function eventName(event: string) {
  const key = 'admin.logs.events.' + event;
  const label = tDynamic(key);
  return label === key ? taskTypeLabel(event) : label;
}

function triggerName(trigger?: string | null) {
  if (trigger === 'scheduler') return m['admin.logs.trigger.scheduler']();
  if (trigger === 'admin') return m['admin.logs.trigger.admin']();
}

const row =
  'min-w-0 items-center gap-x-4 gap-y-2 px-4 py-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,.65fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]';
const missing = '—';

export function LogRecords({
  items,
  onSelect,
}: {
  items: LogItem[];
  onSelect: (id: string, trigger: HTMLButtonElement) => void;
}) {
  const locale = useCurrentLocale();
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'medium',
  });

  return (
    <div>
      <div
        aria-hidden="true"
        className={`bg-muted/40 text-muted-foreground hidden text-xs font-medium xl:grid ${row}`}
      >
        <span>{m['admin.logs.event']()}</span>
        <span>{m['admin.logs.level']()}</span>
        <span>{m['admin.logs.source']()}</span>
        <span>{m['admin.logs.actor']()}</span>
        <span>{m['admin.logs.time']()}</span>
        <span>{m['admin.logs.detail']()}</span>
      </div>
      <ul role="list" className="divide-y border-y">
        {items.map((item) => (
          <li
            key={item.id}
            className={`${row} grid grid-cols-[minmax(0,1fr)_auto] text-sm`}
          >
            <div className="min-w-0">
              <span className="font-medium wrap-anywhere">
                {eventName(item.event)}
              </span>
              <p className="text-muted-foreground text-xs">
                {categoryName[item.category]()}
              </p>
            </div>
            <div className="justify-self-end xl:justify-self-start">
              <LevelBadge
                level={item.level}
                partial={item.code === 'partial_sync'}
              />
            </div>
            <div className="text-muted-foreground col-span-2 flex min-w-0 flex-wrap gap-x-4 gap-y-1 xl:contents">
              <span className="min-w-0 wrap-anywhere">
                <span className="xl:sr-only">{m['admin.logs.source']()} </span>
                {item.source}
              </span>
              <span className="min-w-0 wrap-anywhere">
                <span className="xl:sr-only">{m['admin.logs.actor']()} </span>
                {item.actor ?? missing}
              </span>
            </div>
            <time
              dateTime={new Date(item.createdAt).toISOString()}
              className="text-muted-foreground text-xs tabular-nums"
            >
              {time.format(item.createdAt)}
            </time>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-haspopup="dialog"
              onClick={(event) => onSelect(item.id, event.currentTarget)}
            >
              {m['admin.logs.detail']()}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LogSteps({
  item,
  time,
}: {
  item: LogItem;
  time: Intl.DateTimeFormat;
}) {
  const steps = item.steps;
  if (!steps?.length) return null;

  return (
    <section className="space-y-3 border-t pt-4" aria-labelledby="log-steps">
      <h3 id="log-steps" className="font-medium">
        {m['admin.logs.steps']()}
      </h3>
      <ol className="space-y-3 border-s ps-4">
        {steps.map((step, index) => {
          const status = taskStatuses.find((known) => known === step.status);
          const partial =
            item.code === 'partial_sync' &&
            status === 'failed' &&
            index === steps.length - 1;
          return (
            <li
              key={index}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere"
            >
              {step.stage !== status && (
                <span>{taskCodeLabel(step.stage)}</span>
              )}
              {partial ? (
                <LevelBadge level="warning" partial />
              ) : status ? (
                <TaskStatusBadge status={status} />
              ) : (
                <span>{taskCodeLabel(step.status)}</span>
              )}
              <time
                dateTime={new Date(step.createdAt).toISOString()}
                className="text-muted-foreground text-xs tabular-nums"
              >
                {time.format(step.createdAt)}
              </time>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function LogDetails({
  item,
  close,
  returnFocus,
}: {
  item?: LogItem;
  close: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const locale = useCurrentLocale();
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const trigger = triggerName(item?.trigger);
  const event = item && eventName(item.event);

  return (
    <Sheet
      open={!!item}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        showCloseButton={false}
        finalFocus={returnFocus}
        className="overflow-y-auto p-5 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        {item && (
          <>
            <div className="flex items-start justify-between gap-3">
              <SheetTitle>{m['admin.logs.detail_title']()}</SheetTitle>
              <SheetClose
                render={<Button variant="ghost" size="icon-sm" />}
                aria-label={m['common.action.close']()}
              >
                <X aria-hidden="true" />
              </SheetClose>
            </div>
            <dl className="divide-y">
              {(
                [
                  [
                    m['admin.logs.event'](),
                    <div className="space-y-1">
                      <span>{event}</span>
                      {event !== item.event && (
                        <code className="text-muted-foreground block text-xs">
                          {item.event}
                        </code>
                      )}
                    </div>,
                  ],
                  [m['admin.logs.category'](), categoryName[item.category]()],
                  [
                    m['admin.logs.level'](),
                    <LevelBadge
                      level={item.level}
                      partial={item.code === 'partial_sync'}
                    />,
                  ],
                  [m['admin.logs.time'](), time.format(item.createdAt)],
                  [m['admin.logs.source'](), item.source],
                  ...(trigger
                    ? [[m['admin.logs.trigger'](), trigger] as const]
                    : []),
                  [m['admin.logs.actor'](), item.actor ?? missing],
                  [m['admin.logs.code'](), <code>{item.code ?? missing}</code>],
                  [
                    m['admin.logs.duration'](),
                    item.durationMs == null
                      ? missing
                      : new Intl.NumberFormat(locale, {
                          style: 'unit',
                          unit: 'millisecond',
                        }).format(item.durationMs),
                  ],
                  [
                    m['admin.logs.reference'](),
                    <code>{item.reference ?? missing}</code>,
                  ],
                  [m['admin.logs.record_id'](), <code>{item.id}</code>],
                ] as const
              ).map(([label, value]) => (
                <div
                  key={label}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)] items-start gap-4 py-3"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            <LogSteps item={item} time={time} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
