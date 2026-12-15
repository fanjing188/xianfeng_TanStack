import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { toast } from 'sonner';

import { apiGet, apiPatch, apiPost, apiPut } from '@/lib/api-client';
import {
  campaignSchema,
  policySchema,
  type Campaign,
  type Policy,
} from '@/lib/guest-policy';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const Route = createFileRoute('/admin/guest')({ component: Dashboard });
type Activity = Campaign & { id: string; revision: number };
type Report = {
  cfg: Policy & { revision: number };
  campaigns: Activity[];
  total: number;
  participants: number;
  paid: number;
  budgets: { id: string; held: number; spent: number }[];
  attempts: {
    owner: string;
    keys: string[];
    campaign: string;
    state: string;
    cost: number;
    created: string;
  }[];
  events: { owner: string; created: string; reason: string }[];
  blocks: { id: string; data: string }[];
  visitors: {
    id: string;
    created: string;
    verified?: string;
    purchases: number;
  }[];
};
const url = '/api/admin/guest';
const options = {
  challenge: ['off', 'first', 'always'],
  status: ['draft', 'active', 'paused', 'ended'],
};
function guestLabels(): Record<string, string> {
  return {
    submit: m['guest.admin.submit'](),
    purchase: m['guest.admin.purchase'](),
    login: m['guest.admin.login'](),
    days: m['guest.admin.days'](),
    concurrency: m['guest.admin.concurrency'](),
    paused: m['guest.admin.paused'](),
    budget: m['guest.admin.budget'](),
    zone: m['guest.admin.zone'](),
    challenge: m['guest.admin.challenge'](),
    siteKey: m['guest.admin.siteKey'](),
    off: m['guest.admin.off'](),
    first: m['guest.admin.first'](),
    always: m['guest.admin.always'](),
    name: m['guest.admin.name'](),
    status: m['guest.admin.status'](),
    draft: m['guest.admin.draft'](),
    active: m['guest.admin.active'](),
    ended: m['guest.admin.ended'](),
    start: m['guest.admin.start'](),
    end: m['guest.admin.end'](),
    daily: m['guest.admin.daily'](),
    n: m['guest.admin.n'](),
    ip: m['guest.admin.ip'](),
    tools: m['guest.admin.tools'](),
    models: m['guest.admin.models'](),
    specs: m['guest.admin.specs'](),
    quantity: m['guest.admin.quantity'](),
    dayCount: m['guest.admin.dayCount'](),
    dayBudget: m['guest.admin.dayBudget'](),
    maxCost: m['guest.admin.maxCost'](),
    alert: m['guest.admin.alert'](),
    save: m['guest.admin.save'](),
    saved: m['guest.admin.saved'](),
    invalid: m['guest.admin.invalid'](),
    denied: m['guest.admin.denied'](),
    spent: m['guest.admin.spent'](),
    held: m['guest.admin.held'](),
    left: m['guest.admin.left'](),
    stop: m['guest.admin.stop'](),
    visitors: m['guest.admin.visitors'](),
    participants: m['guest.admin.participants'](),
    paid: m['guest.admin.paid'](),
    conversion: m['guest.admin.conversion'](),
    cents: m['guest.admin.cents'](),
    policy: m['guest.admin.policy'](),
    campaigns: m['guest.admin.campaigns'](),
    attempts: m['guest.admin.attempts'](),
    events: m['guest.admin.events'](),
    blocks: m['guest.admin.blocks'](),
    add: m['guest.admin.add'](),
    edit: m['guest.admin.edit'](),
    copy: m['guest.admin.copy'](),
    bound: m['guest.admin.bound'](),
    local: m['guest.admin.local'](),
    block: m['guest.admin.block'](),
    release: m['guest.admin.release'](),
  };
}
function Editor({
  value,
  save,
  busy,
}: {
  value: Activity | Report['cfg'];
  save: (v: typeof value) => void;
  busy: boolean;
}) {
  const labels = guestLabels();
  const [draft, set] = useState(value);
  const valid = ('id' in draft ? campaignSchema : policySchema).safeParse(
    Object.fromEntries(
      Object.entries(draft).filter(([k]) => !['id', 'revision'].includes(k))
    )
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid.success) save(draft);
      }}
      className="grid gap-4 rounded-xl border p-4 sm:grid-cols-2 xl:grid-cols-3"
    >
      {Object.entries(draft)
        .filter(([k]) => !['id', 'revision'].includes(k))
        .map(([k, v]) => {
          const change = (x: unknown) => set({ ...draft, [k]: x });
          const opts = options[k as keyof typeof options];
          const time = k === 'start' || k === 'end';
          return (
            <label key={k} className="grid content-start gap-2 text-sm">
              <span>{labels[k]}</span>
              {typeof v === 'boolean' ? (
                <input
                  className="accent-primary size-5"
                  type="checkbox"
                  checked={v}
                  onChange={(e) => change(e.target.checked)}
                />
              ) : opts ? (
                <select
                  className="bg-background h-9 rounded-md border px-2"
                  value={String(v)}
                  onChange={(e) => change(e.target.value)}
                >
                  {opts.map((x) => (
                    <option key={x} value={x}>
                      {labels[x]}
                    </option>
                  ))}
                </select>
              ) : Array.isArray(v) ? (
                <Input
                  defaultValue={v.join(',')}
                  onChange={(e) =>
                    change(
                      e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean)
                    )
                  }
                />
              ) : (
                <Input
                  type={
                    time
                      ? 'datetime-local'
                      : typeof v === 'number'
                        ? 'number'
                        : 'text'
                  }
                  value={time ? String(v).slice(0, 16) : String(v)}
                  onChange={(e) =>
                    change(
                      time
                        ? e.target.value
                          ? e.target.value + ':00.000Z'
                          : ''
                        : typeof v === 'number'
                          ? Number(e.target.value)
                          : e.target.value
                    )
                  }
                />
              )}
            </label>
          );
        })}
      <div className="col-span-full flex items-center gap-3">
        <Button disabled={busy || !valid.success}>{labels.save}</Button>
        {!valid.success && (
          <span role="alert">
            {labels.invalid}{' '}
            {labels[String(valid.error.issues[0]?.path[0])] ?? ''}
          </span>
        )}
      </div>
    </form>
  );
}
function fresh(): Activity {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    name: '',
    status: 'draft',
    start: new Date().toISOString(),
    end: new Date(Date.now() + 604800000).toISOString(),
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
function Dashboard() {
  const labels = guestLabels();
  const [tab, setTab] = useState('policy');
  const [editing, edit] = useState<Activity>();
  const report = useQuery({
    queryKey: ['admin-guest'],
    queryFn: () => apiGet<Report>(url),
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    mutationFn: (
      v: Activity | Report['cfg'] | { id: string; hours: number }
    ) =>
      'hours' in v
        ? apiPatch(url, v)
        : 'id' in v
          ? apiPut(url, v)
          : apiPost(url, v),
    onSuccess: async () => {
      edit(undefined);
      await report.refetch();
      toast.success(labels.saved);
    },
    onError: (e) => toast.error(e.message),
  });
  const d = report.data;
  if (!d) return <p>{report.isError ? labels.denied : '…'}</p>;
  const amount = (id: string, max: number, alert = 80) => {
    const b = d.budgets.find((x) => x.id === id);
    const spent = b?.spent ?? 0,
      held = b?.held ?? 0;
    return (
      <span
        className={
          spent + held >= (max * alert) / 100
            ? 'text-destructive font-semibold'
            : ''
        }
      >
        {labels.spent} {spent} · {labels.held} {held} · {labels.left}{' '}
        {max - spent - held}
      </span>
    );
  };
  const form = (v: Activity | Report['cfg']) => (
    <Editor
      key={('id' in v ? v.id : 'site') + v.revision}
      value={v}
      save={(x) => save.mutate(x)}
      busy={save.isPending}
    />
  );
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{m['guest.admin']()}</h1>
        <Button
          variant="outline"
          disabled={save.isPending || d.cfg.paused}
          onClick={() => save.mutate({ ...d.cfg, paused: true })}
        >
          {labels.stop}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [labels.visitors, d.total],
          [labels.participants, d.participants],
          [labels.paid, d.paid],
          [
            labels.conversion,
            d.participants
              ? ((100 * d.paid) / d.participants).toFixed(1) + '%'
              : '—',
          ],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border p-4">
            <div className="text-muted-foreground text-sm">{k}</div>
            <strong className="text-2xl">{v}</strong>
          </div>
        ))}
      </div>
      <p className="text-sm">
        {d.cfg.paused ? labels.paused : labels.active} · {labels.cents} ·{' '}
        {amount('site', d.cfg.budget)}
      </p>
      <div className="flex flex-wrap gap-2">
        {[
          'policy',
          'campaigns',
          'visitors',
          'attempts',
          'events',
          'blocks',
        ].map((t) => (
          <Button
            key={t}
            variant={tab === t ? 'default' : 'outline'}
            onClick={() => setTab(t)}
          >
            {labels[t]}
          </Button>
        ))}
      </div>
      {tab === 'policy' && form(d.cfg)}
      {tab === 'campaigns' && (
        <>
          <Button onClick={() => edit(fresh())}>{labels.add}</Button>
          {editing && form(editing)}
          {d.campaigns.map((c) => (
            <section
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
              key={c.id}
            >
              <div>
                <strong>
                  {c.name} · {labels[c.status]}
                </strong>
                <p className="text-sm">{amount(c.id, c.budget, c.alert)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => edit(c)}>
                  {labels.edit}
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    edit({
                      ...c,
                      id: crypto.randomUUID(),
                      revision: 0,
                      status: 'draft',
                    })
                  }
                >
                  {labels.copy}
                </Button>
                {c.status !== 'ended' && (
                  <Button
                    variant="outline"
                    disabled={save.isPending}
                    onClick={() =>
                      save.mutate({
                        ...c,
                        status: c.status === 'active' ? 'paused' : 'active',
                      })
                    }
                  >
                    {c.status === 'active' ? labels.paused : labels.active}
                  </Button>
                )}
              </div>
            </section>
          ))}
        </>
      )}
      <div className="divide-y text-sm">
        {tab === 'visitors' &&
          d.visitors.map((v) => (
            <p className="py-3" key={v.id}>
              {v.id.slice(-8)} · {new Date(v.created).toLocaleString()} ·{' '}
              {v.verified ? labels.bound : labels.local} ·{' '}
              {m['settings.nav.payments']()} {v.purchases}
            </p>
          ))}
        {tab === 'events' &&
          d.events.map((v, i) => (
            <p className="py-3" key={i}>
              {v.created} · {v.owner.slice(-8)} · {v.reason}
            </p>
          ))}
        {tab === 'attempts' &&
          d.attempts.map((v, i) => (
            <div className="flex flex-wrap items-center gap-3 py-3" key={i}>
              {v.created} · {v.owner.slice(-8)} · {v.state} ·{' '}
              {d.campaigns.find((c) => c.id === v.campaign)?.name ?? v.campaign}{' '}
              · {v.cost}{' '}
              {v.keys.map((k) => (
                <Button
                  size="sm"
                  variant="outline"
                  key={k}
                  disabled={save.isPending}
                  onClick={() => save.mutate({ id: k, hours: 24 })}
                >
                  {labels.block} {k.split(':')[0]} …{k.slice(-5)}
                </Button>
              ))}
            </div>
          ))}
        {tab === 'blocks' &&
          d.blocks.map((v) => (
            <div key={v.id} className="flex flex-wrap items-center gap-3 py-3">
              {v.id.split(':')[0]} …{v.id.slice(-5)} · {v.data}
              <Button
                disabled={save.isPending}
                onClick={() => save.mutate({ id: v.id, hours: 0 })}
              >
                {labels.release}
              </Button>
            </div>
          ))}
      </div>
    </div>
  );
}
