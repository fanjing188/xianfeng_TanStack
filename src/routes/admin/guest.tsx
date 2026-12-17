import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  Activity,
  CircleDollarSign,
  Percent,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { Campaigns } from './-guest-campaigns';
import { CampaignForm, PolicyForm } from './-guest-forms';
import {
  badgeTone,
  money,
  Quota,
  type Activity as GuestActivity,
  type GuestPolicy,
  type Report,
} from './-guest-shared';
import {
  AttemptsTable,
  BlocksTable,
  EventsTable,
  VisitorsTable,
} from './-guest-tables';

export const Route = createFileRoute('/admin/guest')({ component: Dashboard });
const url = '/api/admin/guest';

function BudgetOverview({ data }: { data: Report }) {
  const limit = data.cfg.budget;
  const site = data.budgets.find((budget) => budget.id === 'site');
  const spent = site?.spent ?? 0;
  const held = site?.held ?? 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m['guest.admin.site_budget']()}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Quota
          label={m['guest.admin.budget_in_use']()}
          used={spent + held}
          limit={limit}
          detail={`${Math.round((100 * (spent + held)) / limit)}%`}
        />
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [m['guest.admin.spent'](), spent],
            [m['guest.admin.held'](), held],
            [m['guest.admin.left'](), Math.max(0, limit - spent - held)],
            [m['guest.admin.cap'](), limit],
          ].map(([label, value]) => (
            <div className="min-w-0" key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums">
                {money(Number(value))}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function Dashboard() {
  const [editing, edit] = useState<GuestActivity>();
  const [pauseOpen, setPauseOpen] = useState(false);
  const report = useQuery({
    queryKey: ['admin-guest'],
    queryFn: () => apiGet<Report>(url),
    refetchInterval: 15_000,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (
      value: GuestActivity | GuestPolicy | { id: string; hours: number }
    ) =>
      'hours' in value
        ? apiPatch(url, value)
        : 'id' in value
          ? apiPut(url, value)
          : apiPost(url, value),
    onSuccess: async () => {
      edit(undefined);
      setPauseOpen(false);
      await report.refetch();
      toast.success(m['guest.admin.saved']());
    },
    onError: (error) => toast.error(error.message),
  });
  const data = report.data;
  if (!data)
    return (
      <p className="p-4 text-sm" role="status">
        {report.isError
          ? m['guest.admin.denied']()
          : m['guest.admin.loading']()}
      </p>
    );
  const now = Date.now();
  const stopped = data.cfg.paused || !data.cfg.submit;
  const restrict = (id: string, hours: number) => save.mutate({ id, hours });
  const stats = [
    { label: m['guest.admin.visitor_total'](), value: data.total, icon: Users },
    {
      label: m['guest.admin.participants'](),
      value: data.participants,
      icon: Activity,
    },
    {
      label: m['guest.admin.paid'](),
      value: data.paidVisitors,
      icon: CircleDollarSign,
    },
    {
      label: m['guest.admin.conversion'](),
      value: data.participants
        ? ((100 * data.paid) / data.participants).toFixed(1) + '%'
        : '—',
      icon: Percent,
    },
  ];
  const tabs = [
    {
      id: 'campaigns',
      label: m['guest.admin.campaigns'](),
      count: data.campaigns.length,
    },
    {
      id: 'attempts',
      label: m['guest.admin.attempts'](),
      count: data.attempts.length,
    },
    {
      id: 'visitors',
      label: m['guest.admin.visitor_list'](),
      count: data.visitors.length,
    },
    {
      id: 'events',
      label: m['guest.admin.events'](),
      count: data.events.length,
    },
    {
      id: 'blocks',
      label: m['guest.admin.blocks'](),
      count: data.blocks.length,
    },
    { id: 'policy', label: m['guest.admin.policy']() },
  ];
  return (
    <div className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {m['guest.admin']()}
            </h1>
            <Badge
              variant="outline"
              className={stopped ? badgeTone.amber : badgeTone.green}
            >
              {data.cfg.paused
                ? m['guest.admin.trials_paused']()
                : stopped
                  ? m['guest.admin.off']()
                  : m['guest.admin.operating']()}
            </Badge>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {m['guest.admin.hint']()}
          </p>
        </div>
        <Button
          variant="destructive"
          disabled={save.isPending || data.cfg.paused}
          onClick={() => setPauseOpen(true)}
        >
          <ShieldAlert data-icon="inline-start" />
          {m['guest.admin.stop']()}
        </Button>
      </header>

      {report.isError && (
        <p role="status" className="text-destructive text-sm">
          {m['guest.admin.refresh_failed']()}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map(({ label, value, icon: Icon }) => (
          <Card key={label} size="sm" className="min-w-0">
            <CardContent className="space-y-1">
              <div className="text-muted-foreground flex items-center gap-2 text-xs">
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {label}
              </div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums">
                {value}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <BudgetOverview data={data} />

      <Tabs defaultValue="campaigns" className="min-w-0 flex-col">
        <div className="min-w-0 overflow-x-auto rounded-lg">
          <TabsList aria-label={m['guest.admin']()} className="h-10 min-w-max">
            {tabs.map(({ id, label, count }) => (
              <TabsTrigger value={id} key={id} className="px-2.5">
                {label}
                {count !== undefined && (
                  <span className="bg-muted rounded-full px-1.5 text-xs tabular-nums">
                    {count}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="campaigns" className="min-w-0 pt-2">
          <Campaigns
            data={data}
            now={now}
            edit={edit}
            save={save.mutate}
            busy={save.isPending}
          />
        </TabsContent>
        <TabsContent value="attempts" className="min-w-0 pt-2">
          <AttemptsTable
            data={data}
            restrict={restrict}
            busy={save.isPending}
          />
        </TabsContent>
        <TabsContent value="visitors" className="min-w-0 pt-2">
          <VisitorsTable visitors={data.visitors} />
        </TabsContent>
        <TabsContent value="events" className="min-w-0 pt-2">
          <EventsTable events={data.events} />
        </TabsContent>
        <TabsContent value="blocks" className="min-w-0 pt-2">
          <BlocksTable
            blocks={data.blocks}
            restrict={restrict}
            busy={save.isPending}
            now={now}
          />
        </TabsContent>
        <TabsContent value="policy" className="min-w-0 pt-2">
          <PolicyForm
            key={data.cfg.revision}
            policy={data.cfg}
            save={save.mutate}
            busy={save.isPending}
          />
        </TabsContent>
      </Tabs>

      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open && !save.isPending) edit(undefined);
        }}
      >
        {editing && (
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader className="pr-7">
              <DialogTitle>
                {editing.revision
                  ? m['guest.admin.edit_campaign']()
                  : m['guest.admin.add']()}
              </DialogTitle>
              <DialogDescription>
                {m['guest.admin.editor_hint']()}
              </DialogDescription>
            </DialogHeader>
            <CampaignForm
              key={editing.id}
              activity={editing}
              save={save.mutate}
              close={() => edit(undefined)}
              busy={save.isPending}
            />
          </DialogContent>
        )}
      </Dialog>
      <Dialog
        open={pauseOpen}
        onOpenChange={(open) => {
          if (!save.isPending) setPauseOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader className="pr-7">
            <DialogTitle>{m['guest.admin.stop']()}</DialogTitle>
            <DialogDescription>
              {m['guest.admin.pause_confirm']()}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() => setPauseOpen(false)}
            >
              {m['guest.admin.cancel']()}
            </Button>
            <Button
              variant="destructive"
              disabled={save.isPending || data.cfg.paused}
              onClick={() => save.mutate({ ...data.cfg, paused: true })}
            >
              {m['guest.admin.confirm_pause']()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
