import { Copy, Pencil, Plus } from 'lucide-react';

import { formatDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import {
  ActivityBadge,
  money,
  Quota,
  relativeTime,
  toolName,
  type Activity,
  type Report,
} from './-guest-shared';

function fresh(): Activity {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    name: '',
    status: 'draft',
    start: new Date().toISOString(),
    end: new Date(Date.now() + 604_800_000).toISOString(),
    daily: false,
    n: 3,
    ip: 3,
    tools: [],
    models: [],
    specs: [],
    quantity: 1,
    dayCount: 500,
    dayBudget: 2000,
    budget: 20000,
    maxCost: 5,
    alert: 80,
  };
}

const rank = { active: 0, draft: 1, paused: 2, ended: 3 };
const emptyStats = {
  daySpent: 0,
  dayHeld: 0,
  dayCount: 0,
  totalAttempts: 0,
  successAttempts: 0,
};

export function Campaigns({
  data,
  edit,
  save,
  busy,
  now,
}: {
  data: Report;
  edit: (activity: Activity) => void;
  save: (activity: Activity) => void;
  busy: boolean;
  now: number;
}) {
  const ordered = [...data.campaigns].sort(
    (a, b) => rank[a.status] - rank[b.status]
  );
  const budgetById = new Map(data.budgets.map((budget) => [budget.id, budget]));
  const counts = { active: 0, draft: 0, paused: 0, ended: 0 };
  for (const campaign of ordered) counts[campaign.status] += 1;
  const statuses = ['active', 'draft', 'paused', 'ended'] as const;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {statuses.map((status) => (
            <div
              className="flex items-center gap-1.5 rounded-lg border px-2 py-1"
              key={status}
            >
              <ActivityBadge status={status} />
              <span className="text-xs font-medium tabular-nums">
                {counts[status]}
              </span>
            </div>
          ))}
        </div>
        <Button onClick={() => edit(fresh())} disabled={busy}>
          <Plus data-icon="inline-start" /> {m['guest.admin.add']()}
        </Button>
      </div>
      {!ordered.length && (
        <Card>
          <CardContent className="text-muted-foreground text-center">
            {m['guest.admin.no_campaigns']()}
          </CardContent>
        </Card>
      )}
      {ordered.map((item) => {
        const budget = budgetById.get(item.id);
        const spent = budget?.spent ?? 0;
        const held = budget?.held ?? 0;
        const stats = data.campaignStats[item.id] ?? emptyStats;
        const expired = Date.parse(item.end) <= now;
        const upcoming = Date.parse(item.start) > now;
        const timing = expired
          ? m['guest.admin.expired']()
          : upcoming
            ? m['guest.admin.upcoming']({ time: relativeTime(item.start, now) })
            : m['guest.admin.ends_in']({ time: relativeTime(item.end, now) });
        const rules = [
          [m['guest.admin.n'](), item.n],
          [m['guest.admin.ip'](), item.ip],
          [m['guest.admin.quantity'](), item.quantity],
          [m['guest.admin.cost_cap'](), money(item.maxCost)],
          [
            m['guest.admin.tools_label'](),
            item.tools.map(toolName).join(', ') || m['guest.admin.all_tools'](),
          ],
          [
            m['guest.admin.models_label'](),
            item.models.join(', ') || m['guest.admin.all_models'](),
          ],
          [
            m['guest.admin.specs_label'](),
            item.specs.join(', ') || m['guest.admin.all_specs'](),
          ],
        ];
        return (
          <Card
            key={item.id}
            className={cn(
              'min-w-0',
              item.status === 'active' &&
                'border-emerald-500/40 ring-emerald-500/25'
            )}
          >
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="break-all">{item.name}</CardTitle>
                    <ActivityBadge status={item.status} />
                    <Badge variant="secondary">
                      {item.daily
                        ? m['guest.admin.daily_cycle']()
                        : m['guest.admin.full_cycle']()}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {formatDateTime(item.start)} – {formatDateTime(item.end)} ·{' '}
                    {timing}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {item.status !== 'ended' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => edit(item)}
                    >
                      <Pencil data-icon="inline-start" />
                      {m['guest.admin.edit']()}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      edit({
                        ...item,
                        id: crypto.randomUUID(),
                        revision: 0,
                        status: 'draft',
                      })
                    }
                  >
                    <Copy data-icon="inline-start" />
                    {m['guest.admin.copy']()}
                  </Button>
                  {item.status !== 'ended' && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || (expired && item.status !== 'active')}
                      onClick={() =>
                        save({
                          ...item,
                          status:
                            item.status === 'active' ? 'paused' : 'active',
                        })
                      }
                    >
                      {item.status === 'active'
                        ? m['guest.admin.pause_action']()
                        : m['guest.admin.active']()}
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 rounded-lg border p-3 lg:grid-cols-2">
                <div className="space-y-2">
                  <Quota
                    label={m['guest.admin.campaign_budget']()}
                    used={spent + held}
                    limit={item.budget}
                    alert={item.alert}
                    detail={m['guest.admin.budget_breakdown']({
                      spent: money(spent),
                      held: money(held),
                      limit: money(item.budget),
                    })}
                  />
                  <p className="text-muted-foreground text-xs">
                    {m['guest.admin.campaign_attempts']({
                      success: stats.successAttempts,
                      total: stats.totalAttempts,
                    })}
                  </p>
                </div>
                <div className="space-y-3">
                  <p className="text-muted-foreground text-xs">
                    {data.today} · {data.cfg.zone}
                  </p>
                  <Quota
                    label={m['guest.admin.today_budget']()}
                    used={stats.daySpent + stats.dayHeld}
                    limit={item.dayBudget}
                    alert={item.alert}
                    detail={m['guest.admin.budget_breakdown']({
                      spent: money(stats.daySpent),
                      held: money(stats.dayHeld),
                      limit: money(item.dayBudget),
                    })}
                  />
                  <Quota
                    label={m['guest.admin.today_count']()}
                    used={stats.dayCount}
                    limit={item.dayCount}
                    alert={item.alert}
                    detail={`${stats.dayCount} / ${item.dayCount}`}
                  />
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-4">
                {rules.map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-muted-foreground text-xs">{label}</dt>
                    <dd className="mt-0.5 text-sm font-medium break-words">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
