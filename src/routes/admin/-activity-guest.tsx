import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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

export function useGuestAdmin(
  can: (code: string) => boolean,
  section: string,
  campaign: string,
  go: (id: string) => void,
  filter: (id: string) => void
) {
  const [editing, edit] = useState<GuestActivity>();
  const [pauseOpen, setPauseOpen] = useState(false);
  const report = useQuery({
    queryKey: ['admin-guest'],
    enabled: can('guest.read'),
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
    onSuccess: async (_, value) => {
      edit(undefined);
      setPauseOpen(false);
      await report.refetch();
      if ('id' in value && !('hours' in value) && !value.revision) go(value.id);
      toast.success(m['guest.admin.saved']());
    },
    onError: (error) => toast.error(error.message),
  });
  const data = report.data;
  const core = { report, edit, save };
  if (!can('guest.read') || !data)
    return { ...core, overview: null, risk: null, panel: null, dialogs: null };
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
  const overview = (
    <>
      {' '}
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
    </>
  );
  const risk = (
    <div className="space-y-4">
      {' '}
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
        {can('guest.configure') && (
          <Button
            variant="destructive"
            disabled={save.isPending || data.cfg.paused}
            onClick={() => setPauseOpen(true)}
          >
            <ShieldAlert data-icon="inline-start" />
            {m['guest.admin.stop']()}
          </Button>
        )}
      </header>
      <BudgetOverview data={data} />
    </div>
  );
  const panel = (
    <>
      {section === 'attempts' && (
        <AttemptsTable
          key={campaign}
          campaign={campaign}
          setCampaign={filter}
          data={data}
          restrict={restrict}
          busy={save.isPending || !can('risk.restrict')}
        />
      )}
      {section === 'visitors' && <VisitorsTable visitors={data.visitors} />}
      {section === 'events' && <EventsTable events={data.events} />}
      {section === 'blocks' && (
        <BlocksTable
          blocks={data.blocks}
          restrict={restrict}
          busy={save.isPending || !can('risk.restrict')}
          now={now}
        />
      )}
      {section === 'policy' && (
        <fieldset disabled={!can('guest.configure')}>
          <PolicyForm
            key={data.cfg.revision}
            policy={data.cfg}
            save={save.mutate}
            busy={save.isPending}
          />
        </fieldset>
      )}
    </>
  );
  const dialogs = (
    <>
      {' '}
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
    </>
  );
  return { ...core, overview, risk, panel, dialogs };
}
