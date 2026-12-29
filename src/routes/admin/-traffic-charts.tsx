import type { ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

import type { TrafficClass } from '@/lib/traffic-types';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export const classLabels: Record<TrafficClass, () => string> = {
  human_engaged: m['admin.traffic.class.human_engaged'],
  human_passive: m['admin.traffic.class.human_passive'],
  bot_search: m['admin.traffic.class.bot_search'],
  bot_ai: m['admin.traffic.class.bot_ai'],
  bot_preview: m['admin.traffic.class.bot_preview'],
  bot_automated: m['admin.traffic.class.bot_automated'],
  suspected_bot: m['admin.traffic.class.suspected_bot'],
};

export const emptyValue = '—';

export function count(value: number) {
  return value.toLocaleString(getLocale());
}

export function percent(value: number | null) {
  return value === null
    ? emptyValue
    : value.toLocaleString(getLocale(), {
        style: 'percent',
        maximumFractionDigits: 1,
      });
}

/** Direction is numeric, not a judgement about whether the change is desirable. */
export function TrafficChange({
  value,
  text,
}: {
  value: number | null;
  text: string;
}) {
  if (value === null || !Number.isFinite(value)) return emptyValue;
  const direction = value === 0 ? 'flat' : value > 0 ? 'up' : 'down';
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      data-traffic-change={direction}
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-0.5 rounded-md px-1.5 align-middle text-xs leading-none font-medium whitespace-nowrap tabular-nums',
        direction === 'up'
          ? 'bg-teal-500/10 text-teal-800 dark:text-teal-300'
          : direction === 'down'
            ? 'bg-orange-500/10 text-orange-800 dark:text-orange-300'
            : 'bg-muted text-muted-foreground'
      )}
    >
      {value !== 0 && (
        <Icon aria-hidden className="size-3.5" strokeWidth={2.25} />
      )}
      {text}
    </span>
  );
}

export function TrafficRateChange({
  current,
  previous,
}: {
  current: number;
  previous?: number;
}) {
  if (!previous) return emptyValue;
  const rate = (current - previous) / previous;
  return (
    <TrafficChange value={rate} text={(rate > 0 ? '+' : '') + percent(rate)} />
  );
}

export function ratio(numerator: number, denominator: number) {
  return percent(denominator ? numerator / denominator : null);
}

export function trafficDate(value: string, showTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value || emptyValue;
  return new Intl.DateTimeFormat(getLocale(), {
    month: 'short',
    day: 'numeric',
    ...(showTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: 'UTC',
  }).format(date);
}

export function EmptyTraffic() {
  return (
    <p className="text-muted-foreground py-6 text-center text-sm">
      {m['admin.traffic.empty']()}
    </p>
  );
}

export function TrafficTable({
  embedded = false,
  numeric = [],
  onRowOpen,
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  embedded?: boolean;
  numeric?: number[];
  onRowOpen?: (key: string) => void;
  rows: Array<{ key: string; cells: ReactNode[] }>;
}) {
  // Comparable metrics stay in one row. The table container scrolls on narrow screens.
  const dense = numeric.length > 0;
  return (
    <Card className={embedded ? 'contents' : 'min-w-0'} size="sm">
      {!embedded && (
        <CardHeader>
          <CardTitle>{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={embedded ? 'contents' : 'min-w-0'}>
        {rows.length ? (
          <Table
            aria-label={title}
            role="table"
            className={dense ? 'text-xs sm:text-sm' : 'block sm:table'}
          >
            <TableHeader
              role="rowgroup"
              className={
                dense
                  ? undefined
                  : 'sr-only sm:not-sr-only sm:table-header-group'
              }
            >
              <TableRow role="row">
                {columns.map((column, index) => (
                  <TableHead
                    key={column}
                    role="columnheader"
                    scope="col"
                    className={cn(
                      'bg-muted/50 text-muted-foreground h-9 px-3 text-xs font-medium',
                      dense && 'max-sm:px-2',
                      dense && index === 0 && 'bg-muted sticky left-0 z-10',
                      numeric.includes(index) && 'text-right'
                    )}
                  >
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody
              role="rowgroup"
              className={dense ? undefined : 'block sm:table-row-group'}
            >
              {rows.map(({ key, cells }) => (
                <TableRow
                  key={key}
                  role="row"
                  onClick={
                    onRowOpen
                      ? (event) => {
                          if (
                            event.target instanceof Element &&
                            !event.target.closest('button,a,input,select')
                          )
                            onRowOpen(key);
                        }
                      : undefined
                  }
                  className={
                    dense ? 'h-11' : 'grid gap-2 py-3 sm:table-row sm:py-0'
                  }
                >
                  {cells.map((cell, index) => (
                    <TableCell
                      key={columns[index]}
                      role="cell"
                      className={cn(
                        dense
                          ? 'h-11 px-2 py-0 whitespace-nowrap tabular-nums sm:px-3'
                          : 'grid min-h-6 grid-cols-[2fr_3fr] items-center gap-2 px-0 py-0 whitespace-normal tabular-nums sm:table-cell sm:h-11 sm:px-3 sm:py-1 sm:whitespace-nowrap',
                        dense && index === 0 && 'bg-card sticky left-0 z-10',
                        numeric.includes(index) && 'text-right'
                      )}
                    >
                      {!dense && (
                        <span
                          aria-hidden="true"
                          className="text-muted-foreground min-w-0 text-xs wrap-anywhere sm:hidden"
                        >
                          {columns[index]}
                        </span>
                      )}
                      <div
                        className={cn(
                          'min-w-0 wrap-anywhere',
                          dense &&
                            index === 0 &&
                            'max-w-[34vw] truncate sm:max-w-60 [&_code]:truncate',
                          numeric.includes(index) &&
                            'text-right whitespace-nowrap'
                        )}
                      >
                        {typeof cell === 'number' ? count(cell) : cell}
                      </div>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyTraffic />
        )}
      </CardContent>
    </Card>
  );
}

const reasonLabels: Record<string, () => string> = {
  scanner_path: m['admin.traffic.reason.scanner_path'],
  spoofed_search_bot: m['admin.traffic.reason.spoofed_search_bot'],
  known_bot_ua: m['admin.traffic.reason.known_bot_ua'],
  automated_ua: m['admin.traffic.reason.automated_ua'],
  verified_edge_bot: m['admin.traffic.reason.verified_edge_bot'],
  missing_user_agent: m['admin.traffic.reason.missing_user_agent'],
  missing_accept_language: m['admin.traffic.reason.missing_accept_language'],
  missing_sec_fetch: m['admin.traffic.reason.missing_sec_fetch'],
  missing_sec_ch_ua: m['admin.traffic.reason.missing_sec_ch_ua'],
  dc_asn: m['admin.traffic.reason.dc_asn'],
  awaiting_js_beacon: m['admin.traffic.reason.awaiting_js_beacon'],
  headless: m['admin.traffic.reason.headless'],
  rapid_interaction: m['admin.traffic.reason.rapid_interaction'],
  js_interaction: m['admin.traffic.reason.js_interaction'],
  js_visible: m['admin.traffic.reason.js_visible'],
  human_verified: m['admin.traffic.reason.human_verified'],
  high_frequency: m['admin.traffic.reason.high_frequency'],
};

export function ReasonBadges({ reasons }: { reasons: string[] }) {
  return reasons.length ? (
    <div className="flex max-w-xs flex-wrap gap-1">
      {reasons.map((reason) => (
        <Badge
          variant="outline"
          key={reason}
          className="h-auto max-w-full py-0.5 leading-snug wrap-anywhere whitespace-normal"
        >
          {Object.hasOwn(reasonLabels, reason)
            ? reasonLabels[reason]()
            : m['admin.traffic.reason.other']({ code: reason })}
        </Badge>
      ))}
    </div>
  ) : (
    emptyValue
  );
}
