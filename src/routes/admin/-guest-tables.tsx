import { useState, type ReactNode } from 'react';
import { Link, useRouteContext } from '@tanstack/react-router';
import { Ellipsis, Search } from 'lucide-react';

import { useCurrentLocale } from '@/core/i18n/navigation';
import { taskReferencePattern } from '@/config/tasks';
import { localizeBilingualText } from '@/lib/activity-admin';
import { taskReference } from '@/lib/task-labels';
import { formatDateTime } from '@/lib/time';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import { CopyButton } from './-copy-button';
import {
  badgeTone,
  dollars,
  money,
  relativeTime,
  toolName,
  type Report,
  type Restrict,
} from './-guest-shared';

function short(id: string) {
  return id.length > 12 ? '…' + id.slice(-8) : id;
}

function VisitorId({
  id,
  linked,
  badge,
}: {
  id: string;
  linked?: boolean;
  badge?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {badge && (
        <Badge variant="outline" className={badgeTone.amber}>
          {m['guest.admin.anonymous']()}
        </Badge>
      )}
      {id ? (
        <>
          {linked ? (
            <Link
              to="/admin/users/$id"
              params={{ id }}
              className="font-mono text-xs underline-offset-4 hover:underline"
            >
              {short(id)}
            </Link>
          ) : (
            <code className="text-xs">{short(id)}</code>
          )}
          <CopyButton value={id} />
        </>
      ) : (
        '—'
      )}
    </div>
  );
}

function GuestTable({
  headers,
  empty,
  children,
}: {
  headers: string[];
  empty?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl border">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            {headers.map((heading) => (
              <TableHead key={heading} scope="col">
                {heading}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {empty ? (
            <TableRow>
              <TableCell
                colSpan={headers.length}
                className="text-muted-foreground h-24 text-center whitespace-normal"
              >
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            children
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function attemptStatuses() {
  return {
    success: { label: m['guest.admin.settled'](), tone: badgeTone.green },
    held: { label: m['guest.admin.reserved'](), tone: badgeTone.amber },
    failed: { label: m['guest.admin.released'](), tone: '' },
  };
}

export function AttemptsTable({
  campaign,
  setCampaign,
  data,
  restrict,
  busy,
}: {
  campaign: string;
  setCampaign: (id: string) => void;
  data: Report;
  restrict: Restrict;
  busy: boolean;
}) {
  const locale = useCurrentLocale();
  const { sections } = useRouteContext({ from: '/admin' });
  const canReadTasks = sections.includes('/tasks');
  const [status, setStatus] = useState('');

  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase().replace(taskReferencePattern, '$1');
  const rows = data.attempts.filter(
    (row) =>
      (!status || row.state === status) &&
      (!campaign || row.campaign === campaign) &&
      (!query ||
        [row.id, row.owner, row.guestEmail].some((value) =>
          value?.toLowerCase().includes(query)
        ))
  );
  const costs = rows.reduce((sum, row) => sum + row.cost, 0);
  const statuses = attemptStatuses();
  const paid = m['guest.admin.paid_source']();
  const campaignNames = new Map(
    data.campaigns.map(({ id, name }) => [
      id,
      localizeBilingualText(name, locale) || m['ops.unknownCampaign'](),
    ])
  );
  for (const row of data.attempts) {
    if (!row.isPaid && !campaignNames.has(row.campaign))
      campaignNames.set(row.campaign, m['ops.unknownCampaign']());
  }
  const all = m['guest.admin.all']();
  const selectClass =
    'border-input bg-background h-9 min-w-0 rounded-lg border px-2 text-sm';
  const actions = m['guest.admin.actions']();
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="relative min-w-0">
          <Search
            aria-hidden="true"
            className="text-muted-foreground absolute top-2.5 left-2.5 size-4"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 pl-8"
            aria-label={m['guest.admin.task_search']()}
            placeholder={m['guest.admin.task_search']()}
          />
        </div>
        <select
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label={m['guest.admin.status']()}
        >
          <option value="">
            {m['guest.admin.status']()} · {all}
          </option>
          {Object.entries(statuses).map(([key, value]) => (
            <option value={key} key={key}>
              {value.label}
            </option>
          ))}
        </select>
        <select
          className={selectClass}
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
          aria-label={m['guest.admin.source']()}
        >
          <option value="">
            {m['guest.admin.source']()} · {all}
          </option>
          <option value="paid">{paid}</option>
          {[...campaignNames]
            .filter(([id]) => id !== 'paid')
            .map(([id, name]) => (
              <option value={id} key={id}>
                {name}
              </option>
            ))}
        </select>
      </div>
      <div className="bg-muted/50 text-muted-foreground flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm">
        <span>
          {m['guest.admin.attempt_scope']({
            count: rows.length,
            total: data.attempts.length,
          })}
        </span>
        <strong className="text-foreground tabular-nums">
          {m['guest.admin.filtered_cost']({ amount: money(costs) })}
        </strong>
      </div>
      <GuestTable
        headers={[
          m['guest.admin.time'](),
          m['guest.admin.visitors'](),
          m['guest.admin.source'](),
          m['guest.admin.tool_model'](),
          m['guest.admin.status'](),
          m['guest.admin.cost'](),
          actions,
        ]}
        empty={rows.length ? undefined : m['guest.admin.no_attempts']()}
      >
        {rows.map((row) => {
          const state = statuses[row.state as keyof typeof statuses];
          const canOpenTask = canReadTasks && !!row.taskStatus;
          return (
            <TableRow key={row.id}>
              <TableCell>{formatDateTime(row.created)}</TableCell>
              <TableCell>
                <VisitorId id={row.owner} linked badge />
                {row.guestEmail && (
                  <p className="text-muted-foreground max-w-48 text-xs break-all whitespace-normal">
                    {row.guestEmail}
                  </p>
                )}
              </TableCell>
              <TableCell>
                <Badge
                  variant={row.isPaid ? 'secondary' : 'outline'}
                  className="h-auto max-w-40 py-0.5 break-all whitespace-normal"
                >
                  {row.isPaid ? paid : campaignNames.get(row.campaign)}
                </Badge>
              </TableCell>
              <TableCell>
                <div className="max-w-48 font-medium break-words whitespace-normal">
                  {row.tool ? toolName(row.tool) : '—'}
                </div>
                {row.model && (
                  <div className="text-muted-foreground max-w-48 text-xs break-all whitespace-normal">
                    {row.model}
                  </div>
                )}
                <div className="flex items-center">
                  {canOpenTask ? (
                    <Link
                      to="/admin/tasks"
                      search={{ taskId: row.id }}
                      className="text-muted-foreground font-mono text-xs underline-offset-4 hover:underline"
                      title={row.id}
                    >
                      {taskReference(row.id)}
                    </Link>
                  ) : (
                    <code className="text-muted-foreground text-xs">
                      {row.taskStatus ? taskReference(row.id) : short(row.id)}
                    </code>
                  )}
                  <CopyButton value={row.id} />
                </div>
              </TableCell>
              <TableCell>
                <Badge variant="outline" className={state?.tone}>
                  {state?.label ?? row.state}
                </Badge>
              </TableCell>
              <TableCell className="tabular-nums">
                {row.cost ? (
                  <>
                    <div className="font-medium">{dollars(row.cost)}</div>
                    <div className="text-muted-foreground text-xs">
                      {row.cost}¢
                    </div>
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {row.state === 'failed'
                      ? m['guest.admin.released']()
                      : row.isPaid
                        ? m['guest.admin.no_trial_charge']()
                        : m['guest.admin.free']()}
                  </span>
                )}
              </TableCell>
              <TableCell>
                {(canOpenTask || row.keys.length > 0) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={actions}
                        />
                      }
                    >
                      <Ellipsis />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {canOpenTask && (
                        <DropdownMenuItem
                          nativeButton={false}
                          render={
                            <Link
                              to="/admin/tasks"
                              search={{ taskId: row.id }}
                            />
                          }
                        >
                          {m['guest.admin.view_tasks']()}
                        </DropdownMenuItem>
                      )}
                      {[...new Set(row.keys)].map((key) => (
                        <DropdownMenuItem
                          key={key}
                          disabled={busy}
                          onClick={() => restrict(key, 24)}
                        >
                          {key.startsWith('ip:')
                            ? m['guest.admin.block_ip']()
                            : m['guest.admin.block_device']()}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </GuestTable>
    </div>
  );
}

export function VisitorsTable({ visitors }: { visitors: Report['visitors'] }) {
  return (
    <GuestTable
      headers={[
        m['guest.admin.visitors'](),
        m['guest.admin.binding'](),
        m['guest.admin.purchases'](),
        m['guest.admin.created'](),
      ]}
      empty={visitors.length ? undefined : m['guest.admin.no_visitors']()}
    >
      {visitors.map((row) => (
        <TableRow key={row.id}>
          <TableCell>
            <VisitorId id={row.id} linked badge />
          </TableCell>
          <TableCell>
            <Badge
              variant="outline"
              className={row.verified ? badgeTone.green : undefined}
            >
              {row.verified
                ? m['guest.admin.bound']()
                : m['guest.admin.local']()}
            </Badge>
            {row.email && (
              <p className="text-muted-foreground mt-1 max-w-60 text-xs break-all whitespace-normal">
                {row.email}
              </p>
            )}
          </TableCell>
          <TableCell className="tabular-nums">{row.purchases}</TableCell>
          <TableCell>{formatDateTime(row.created)}</TableCell>
        </TableRow>
      ))}
    </GuestTable>
  );
}

export function EventsTable({ events }: { events: Report['events'] }) {
  const reasons: Record<string, string> = {
    challenge_required: m['guest.admin.reason_challenge'](),
    trial_exhausted: m['guest.admin.reason_exhausted'](),
    limit_reached: m['guest.admin.reason_limit'](),
    email_bound: m['guest.admin.bound'](),
    recovered: m['guest.admin.reason_recovered'](),
    checkout_limit: m['guest.admin.reason_checkout'](),
    restricted: m['guest.admin.reason_restricted'](),
    campaign_changed: m['guest.admin.reason_campaign'](),
    trial_unavailable: m['guest.admin.reason_unavailable'](),
    disabled: m['guest.admin.off'](),
  };
  return (
    <GuestTable
      headers={[
        m['guest.admin.time'](),
        m['guest.admin.visitors'](),
        m['guest.admin.reason'](),
      ]}
      empty={events.length ? undefined : m['guest.admin.no_events']()}
    >
      {events.map((row) => (
        <TableRow key={row.id}>
          <TableCell>{formatDateTime(row.created)}</TableCell>
          <TableCell>
            <VisitorId id={row.owner} />
          </TableCell>
          <TableCell>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">
                {Object.hasOwn(reasons, row.reason)
                  ? reasons[row.reason]
                  : m['guest.admin.reason_other']()}
              </Badge>
              <code className="text-muted-foreground text-xs">
                {row.reason}
              </code>
            </div>
          </TableCell>
        </TableRow>
      ))}
    </GuestTable>
  );
}

export function BlocksTable({
  blocks,
  restrict,
  busy,
  now,
}: {
  blocks: Report['blocks'];
  restrict: Restrict;
  busy: boolean;
  now: number;
}) {
  return (
    <GuestTable
      headers={[
        m['guest.admin.dimension'](),
        m['guest.admin.identifier'](),
        m['guest.admin.expires'](),
        m['guest.admin.actions'](),
      ]}
      empty={blocks.length ? undefined : m['guest.admin.no_blocks']()}
    >
      {blocks.map((row) => (
        <TableRow key={row.id}>
          <TableCell>
            <Badge variant="outline">
              {row.id.startsWith('ip:') ? 'IP' : m['guest.admin.device']()}
            </Badge>
          </TableCell>
          <TableCell>
            <code className="text-xs">…{row.id.slice(-5)}</code>
          </TableCell>
          <TableCell>
            {formatDateTime(row.data)}
            <div className="text-muted-foreground text-xs">
              {relativeTime(row.data, now)}
            </div>
          </TableCell>
          <TableCell>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => restrict(row.id, 0)}
            >
              {m['guest.admin.release']()}
            </Button>
          </TableCell>
        </TableRow>
      ))}
    </GuestTable>
  );
}
