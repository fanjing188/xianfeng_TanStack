import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { rewardState } from '@/lib/activity-admin';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import type { Receipt, Reward, RewardConfig } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { DataTable } from '@/components/data-table';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import { RewardForm } from './-reward-form';

type Report = {
  campaigns: Reward[];
  todayPeople: number;
  todayIssued: number;
  records: Receipt[];
};
const base = '/api/admin/rewards';
const label = (key: string) => tDynamic('rewards.' + key);
const date = (v: string) => new Date(v).toLocaleString();
export function useRewardAdmin(
  can: (code: string) => boolean,
  campaign: string,
  filter: (id: string) => void,
  done: (kind?: RewardConfig['kind']) => void
) {
  const zh = useCurrentLocale() === 'zh',
    client = useQueryClient();
  const [paging, changePage] = useState({ campaign, page: 1 });
  const page = paging.campaign === campaign ? paging.page : 1;
  const setPage = (page: number) => changePage({ campaign, page });
  const [edit, setEdit] = useState<{
    row?: Reward;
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
      config?: RewardConfig;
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
        done(input.config?.kind);
      }
      await Promise.all(
        ['admin-rewards', 'rewards'].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      );
    },
  });
  const data = query.data,
    rows = data?.campaigns ?? [];
  const error = mutation.isError && (
    <p className="text-destructive" role="alert">
      {m['rewards.conflict']()}
    </p>
  );
  const open = (
    row?: Reward,
    copy = false,
    kind: RewardConfig['kind'] = 'daily'
  ) => {
    mutation.reset();
    setEdit({ row, copy, kind });
  };
  const summary = {
    active: data
      ? rows.filter((r) => rewardState(r, Date.now()) === 'active').length
      : undefined,
    ...Object.fromEntries(
      (['spent', 'remaining', 'expired'] as const).map((key) => [
        key,
        data ? rows.reduce((sum, r) => sum + r[key], 0) : undefined,
      ])
    ),
    todayPeople: data?.todayPeople,
    todayIssued: data?.todayIssued,
    issued: data ? rows.reduce((sum, r) => sum + r.issued, 0) : undefined,
  };
  const overview = (
    <>
      {' '}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Object.entries(summary).map(([k, v]) => (
          <div key={k} className="bg-card rounded-xl border p-4">
            <p className="text-muted-foreground text-sm">{label(k)}</p>
            <strong className="text-2xl">{v ?? '—'}</strong>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-sm">{m['rewards.summary']()}</p>
    </>
  );
  const detail = (r: Reward) => (
    <article
      key={r.id}
      className="bg-card space-y-4 rounded-xl border p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
          {zh ? r.zh : r.en}
        </h2>
        <span className="bg-muted rounded-full px-3 py-1">
          {['day', 'cap'].includes(rewardState(r, Date.now()))
            ? tDynamic('ops.' + rewardState(r, Date.now()))
            : label(rewardState(r, Date.now()))}
        </span>
        <span>
          {label(r.kind)} · +{r.amount}
        </span>
      </div>
      <p>
        {date(r.start)} – {date(r.end)} · UTC{r.offset >= 0 ? '+' : ''}
        {r.offset / 60}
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
        <DialogContent
          aria-describedby={undefined}
          className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        >
          <DialogTitle>
            {label(edit?.copy ? 'copy' : edit?.row ? 'edit' : 'new')}
          </DialogTitle>
          {edit && (
            <RewardForm
              initialKind={edit.kind}
              original={edit.row}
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
            {zh ? r.zh : r.en}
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
          { header: label('campaign'), cell: (r) => r.title },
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
  return { query, overview, dialogs, records, detail, mutation, open };
}
