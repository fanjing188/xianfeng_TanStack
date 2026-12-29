import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

import { hasCurrentTrial } from '@/lib/activity-admin';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import { activityTypeError, activityTypesKey } from './-activity-types';
import { activityErrorCode, useActivityConfirmation } from './-activity-ui';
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
type GuestDelete = { action: 'delete'; id: string; revision: number };

export function guestError(error: unknown) {
  const code = activityErrorCode(error);
  switch (code) {
    case 'conflict':
    case 'guest_conflict':
    case 'guest_campaign_conflict':
    case 'policy_changed':
      return m['ops.v5.guestConflict']();
    case 'guest_not_draft':
    case 'guest_campaign_not_draft':
      return m['ops.v5.guestDraftOnly']();
    case 'guest_campaign_risk_linked':
      return m['ops.v5.guestRiskLinked']();
    case 'activity_limit_below_used':
      return m['ops.v5.limitBelowUsed']();
    case 'guest_campaign_in_use':
      return m['ops.v5.guestDraftInUse']();
    case '活动已过期，请调整草稿时间或复制活动':
      return m['ops.v5.guestExpired']();
    case '已结束或周期不可修改，请复制活动':
      return m['ops.v5.guestClosed']();
    case '请先启用支付并配置邮件服务':
      return m['ops.v5.guestNeedsPaymentEmail']();
    case '请配置 Turnstile 站点密钥和服务端密钥':
      return m['ops.v5.missingVerification']();
    case '请先配置可信代理的 GUEST_IP_HEADER':
      return m['ops.v5.missingNetwork']();
    default:
      return activityTypeError(error) ?? m['ops.v5.requestFailed']();
  }
}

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
  filter: (id: string) => void
) {
  const client = useQueryClient();
  const confirmation = useActivityConfirmation();
  const report = useQuery({
    queryKey: ['admin-guest'],
    enabled: can('guest.read'),
    queryFn: () => apiGet<Report>(url),
    refetchInterval: 15_000,
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: async (
      value:
        | (GuestActivity & { typeId?: string })
        | GuestPolicy
        | GuestDelete
        | { id: string; hours: number }
    ) => {
      if ('action' in value)
        return apiDelete(
          `${url}?${new URLSearchParams({ id: value.id, revision: String(value.revision) })}`
        );
      if ('hours' in value) return apiPatch(url, value);
      return 'id' in value ? apiPut(url, value) : apiPost(url, value);
    },
    onSuccess: async (_, value) => {
      await Promise.all([
        report.refetch(),
        client.invalidateQueries({ queryKey: ['admin-activity-risk'] }),
        ...('submit' in value
          ? [client.invalidateQueries({ queryKey: ['visitor'] })]
          : []),
        ...('id' in value && !('hours' in value)
          ? [client.invalidateQueries({ queryKey: activityTypesKey })]
          : []),
      ]);
      toast.success(m['guest.admin.saved']());
    },
    onError: (error) => toast.error(guestError(error)),
  });
  const data = report.isSuccess ? report.data : undefined;
  const core = { report, save };
  if (!can('guest.read') || !data)
    return {
      ...core,
      risk: null,
      panel: null,
      dialogs: null,
      status: null,
      pause: null,
      security: null,
    };
  const now = Date.now();
  const stopped = data.cfg.paused || !data.cfg.submit;
  const scheduledNow = hasCurrentTrial(data.campaigns, now);
  const restrict = (id: string, hours: number) => save.mutate({ id, hours });
  const status = (
    <Badge
      variant="outline"
      className={stopped || !scheduledNow ? badgeTone.amber : badgeTone.green}
    >
      {data.cfg.paused
        ? m['guest.admin.trials_paused']()
        : stopped
          ? m['ops.v2.submit_disabled']()
          : scheduledNow
            ? m['guest.admin.operating']()
            : m['ops.v2.noLiveTrial']()}
    </Badge>
  );
  const pause = can('guest.configure') && !data.cfg.paused && (
    <Button
      variant="destructive"
      size="sm"
      disabled={save.isPending}
      onClick={() =>
        confirmation.confirm({
          title: m['guest.admin.stop'](),
          confirmLabel: m['guest.admin.confirm_pause'](),
          warning: m['guest.admin.pause_confirm'](),
          destructive: true,
          run: () => save.mutateAsync({ ...data.cfg, paused: true }),
          message: guestError,
        })
      }
    >
      <ShieldAlert data-icon="inline-start" />
      {m['guest.admin.stop']()}
    </Button>
  );
  const risk = <BudgetOverview data={data} />;
  const security = (
    <>
      <BlocksTable
        blocks={data.blocks ?? []}
        restrict={restrict}
        busy={save.isPending || !can('risk.restrict')}
        now={now}
      />
      <EventsTable events={data.events ?? []} />
    </>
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
    </>
  );
  return {
    ...core,
    risk,
    panel,
    dialogs: confirmation.dialog,
    status,
    pause,
    security,
  };
}
