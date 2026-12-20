import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import type { Receipt, Reward, RewardConfig } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { DataTable } from '@/components/data-table';
import { Dialog, DialogTitle } from '@/components/ui/dialog';

import {
  activityTypeError,
  activityTypeId,
  activityTypesKey,
  type ActivityType,
} from './-activity-types';
import {
  activityDrawer,
  activityErrorCode,
  localizeBilingualText,
  localizedActivityName,
} from './-activity-ui';
import { RewardForm } from './-reward-form';

type Report = {
  campaigns: Reward[];
  todayPeople: number;
  todayIssued: number;
  trend: { day: string; credits: number }[];
  records: Receipt[];
};
const base = '/api/admin/rewards';
const label = (key: string) => tDynamic('rewards.' + key);
const date = (v: string) => new Date(v).toLocaleString();
export function rewardError(error: unknown, deleting = false) {
  switch (activityErrorCode(error)) {
    case 'reward_conflict':
      return m['rewards.conflict']();
    case 'reward_limit_below_used':
      return m['ops.v5.rewardLimit']();
    case 'reward_locked':
      return deleting
        ? m['ops.v5.rewardDeleteLocked']()
        : m['ops.v5.rewardLocked']();
    case 'reward_closed':
      return m['ops.v5.rewardClosed']();
    case 'reward_not_draft':
      return m['ops.v5.rewardNotDraft']();
    default:
      return activityTypeError(error) ?? m['ops.v5.requestFailed']();
  }
}

export function useRewardAdmin(
  can: (code: string) => boolean,
  campaign: string,
  filter: (id: string) => void,
  done: (kind?: RewardConfig['kind']) => void,
  activityTypes: ReadonlyMap<string, ActivityType>
) {
  const locale = useCurrentLocale(),
    client = useQueryClient();
  const [paging, changePage] = useState({ campaign, page: 1 });
  const page = paging.campaign === campaign ? paging.page : 1;
  const setPage = (page: number) => changePage({ campaign, page });
  const [edit, setEdit] = useState<{
    row?: Reward;
    activityType?: ActivityType;
    copy: boolean;
    kind: RewardConfig['kind'];
  }>();
  const query = useQuery({
    enabled: can('rewards.read'),
    queryKey: ['admin-rewards', campaign, page],
    queryFn: () =>
      apiGet<Report>(
        base + '?page=' + page + (campaign ? '&campaign=' + campaign : '')
      ),
    refetchInterval: 60000,
  });
  const mutation = useMutation({
    mutationFn: ({
      action,
      row,
      config,
    }: {
      action: string;
      row?: Reward;
      config?: RewardConfig & { typeId?: string };
    }) => {
      const ref = { id: row?.id, revision: row?.revision };
      return action === 'create'
        ? apiPost(base, { config })
        : action === 'update'
          ? apiPut(base, { ...ref, config })
          : apiPost(base + '/' + action, ref);
    },
    onSettled: async (_, err, input) => {
      if (!err) {
        setEdit(undefined);
        if (input.action === 'create') done(input.config?.kind);
      }
      await Promise.all([
        ...['admin-rewards', 'admin-activity-risk', 'rewards'].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        ),
        ...(!err
          ? [client.invalidateQueries({ queryKey: activityTypesKey })]
          : []),
      ]);
    },
  });
  const data = query.data,
    rows = data?.campaigns ?? [];
  const name = (row: Pick<Reward, 'en' | 'zh'>) =>
    localizedActivityName(locale, row.en, row.zh) || m['ops.unknownCampaign']();
  const campaignNames = new Map(
    rows.map((row) => [row.en + ' / ' + row.zh, name(row)])
  );
  const receiptName = (title: string) =>
    campaignNames.get(title) ?? localizeBilingualText(title, locale);
  const error = mutation.isError && (
    <p className="text-destructive" role="alert">
      {rewardError(mutation.error, mutation.variables?.action === 'delete')}
    </p>
  );
  const open = (
    row?: Reward,
    copy = false,
    kind: RewardConfig['kind'] = 'daily',
    activityType?: ActivityType
  ) => {
    mutation.reset();
    setEdit({
      row,
      copy,
      kind,
      activityType:
        activityType ??
        (row && activityTypes.get(activityTypeId(row, row.kind))),
    });
  };
  const detail = (r: Reward) => (
    <article
      key={r.id}
      className="bg-card space-y-4 rounded-xl border p-4 text-sm"
    >
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <strong className="text-foreground text-sm">
          +{r.amount} {m['ops.credit']()}
        </strong>
        <span>
          UTC{r.offset >= 0 ? '+' : ''}
          {r.offset / 60}
        </span>
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Object.entries({
          todayIssued: r.today + ' / ' + r.dailyCap,
          issued: r.issued + ' / ' + r.totalCap,
          left: r.totalCap - r.issued,
          people: r.people,
          claims: r.claims,
          spent: r.spent,
          remaining: r.remaining,
          expired: r.expired,
        }).map(([k, v]) => (
          <div key={k}>
            <span className="text-muted-foreground block">{label(k)}</span>
            {v}
          </div>
        ))}
      </div>
    </article>
  );
  const dialogs = (
    <>
      {!edit && error}{' '}
      <Dialog
        open={!!edit}
        onOpenChange={(v) => {
          if (!v && !mutation.isPending) setEdit(undefined);
        }}
      >
        <DialogContent aria-describedby={undefined} className={activityDrawer}>
          <DialogTitle>
            {label(edit?.copy ? 'copy' : edit?.row ? 'edit' : 'new')}
          </DialogTitle>
          {edit && (
            <RewardForm
              initialKind={edit.kind}
              original={edit.row}
              activityType={edit.activityType}
              activityTypes={activityTypes}
              copy={edit.copy}
              pending={mutation.isPending}
              save={(config) =>
                mutation.mutate({
                  action: edit.copy || !edit.row ? 'create' : 'update',
                  row: edit.row,
                  config,
                })
              }
            />
          )}
          {error}
        </DialogContent>
      </Dialog>
    </>
  );
  const records = (
    <>
      {' '}
      <h2 className="text-lg font-semibold">{m['rewards.history']()}</h2>
      <select
        className="bg-background max-w-full rounded-md border p-2"
        aria-label={m['rewards.campaign']()}
        value={campaign}
        onChange={(e) => {
          filter(e.target.value);
          setPage(1);
        }}
      >
        <option value="">{m['rewards.all']()}</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {name(r)}
          </option>
        ))}
      </select>
      <DataTable<Receipt>
        rowKey={(r) => r.id}
        data={data?.records ?? []}
        loading={query.isLoading}
        total={rows
          .filter((r) => !campaign || campaign === r.id)
          .reduce((s, r) => s + r.claims, 0)}
        page={page}
        pageSize={25}
        onPageChange={setPage}
        columns={[
          { header: label('user'), cell: (r) => r.userId },
          { header: label('campaign'), cell: (r) => receiptName(r.title) },
          { header: label('date'), cell: (r) => date(r.claimedAt) },
          { header: label('issued'), cell: (r) => r.amount },
          {
            header: label('remaining'),
            cell: (r) =>
              r.expiresAt && Date.parse(r.expiresAt) <= Date.now()
                ? 0
                : r.remaining,
          },
          {
            header: label('expires'),
            cell: (r) => (r.expiresAt ? date(r.expiresAt) : label('forever')),
          },
        ]}
      />
    </>
  );
  return { query, dialogs, records, detail, mutation, open };
}
