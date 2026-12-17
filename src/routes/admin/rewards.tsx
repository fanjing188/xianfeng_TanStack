import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import type { Receipt, Reward, RewardConfig } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

import { RewardForm } from './-reward-form';

export const Route = createFileRoute('/admin/rewards')({
  component: Dashboard,
});
type Report = {
  campaigns: Reward[];
  todayPeople: number;
  todayIssued: number;
  records: Receipt[];
};
const base = '/api/admin/rewards';
const label = (key: string) => tDynamic('rewards.' + key);
const date = (v: string) => new Date(v).toLocaleString();
function status(r: Reward) {
  if (r.status === 'draft') return 'draft';
  if (Date.parse(r.end) <= Date.now()) return 'ended';
  if (r.status === 'active' && Date.parse(r.start) > Date.now())
    return 'scheduled';
  return r.status;
}
function Dashboard() {
  const zh = useCurrentLocale() === 'zh',
    client = useQueryClient();
  const [campaign, filter] = useState(''),
    [page, setPage] = useState(1);
  const [edit, setEdit] = useState<{ row?: Reward; copy: boolean }>();
  const query = useQuery({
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
    onSettled: async (_, err) => {
      if (!err) setEdit(undefined);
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
  const open = (row?: Reward, copy = false) => {
    mutation.reset();
    setEdit({ row, copy });
  };
  const summary = {
    active: data
      ? rows.filter((r) => status(r) === 'active').length
      : undefined,
    todayPeople: data?.todayPeople,
    todayIssued: data?.todayIssued,
    issued: data ? rows.reduce((sum, r) => sum + r.issued, 0) : undefined,
  };
  return (
    <div className="min-w-0 space-y-5 p-3 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{m['rewards.admin']()}</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void query.refetch()}>
            {m['rewards.refresh']()}
          </Button>
          <Button onClick={() => open()}>{m['rewards.new']()}</Button>
        </div>
      </header>
      {query.isError && <p role="alert">{m['rewards.failed']()}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Object.entries(summary).map(([k, v]) => (
          <div key={k} className="bg-card rounded-xl border p-4">
            <p className="text-muted-foreground text-sm">{label(k)}</p>
            <strong className="text-2xl">{v ?? '—'}</strong>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-sm">{m['rewards.summary']()}</p>
      {!edit && error}
      {rows.map((r) => (
        <article
          key={r.id}
          className="bg-card space-y-4 rounded-xl border p-4 text-sm"
        >
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">
              {zh ? r.zh : r.en}
            </h2>
            <span className="bg-muted rounded-full px-3 py-1">
              {label(status(r))}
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
          <div className="flex flex-wrap gap-2">
            {[
              'copy',
              ...(status(r) === 'ended'
                ? []
                : ['edit', r.status === 'active' ? 'pause' : 'publish', 'end']),
            ].map((action) => (
              <Button
                key={action}
                disabled={mutation.isPending}
                size="sm"
                variant={action === 'publish' ? 'default' : 'outline'}
                onClick={() => {
                  if (action === 'edit' || action === 'copy')
                    open(r, action === 'copy');
                  else if (
                    action !== 'end' ||
                    window.confirm(m['rewards.confirm']())
                  )
                    mutation.mutate({ action, row: r });
                }}
              >
                {label(action === 'end' ? 'endAction' : action)}
              </Button>
            ))}
          </div>
        </article>
      ))}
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
    </div>
  );
}
