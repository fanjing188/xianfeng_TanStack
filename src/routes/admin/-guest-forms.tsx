import { useState } from 'react';

import {
  campaignSchema,
  policySchema,
  type Campaign,
  type Policy,
} from '@/lib/guest-policy';
import { formatDateTime } from '@/lib/time';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

import {
  activityStatus,
  money,
  type Activity,
  type GuestPolicy,
} from './-guest-shared';

function labels() {
  return {
    name: m['guest.admin.name'](),
    status: m['guest.admin.status'](),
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
    budget: m['guest.admin.budget'](),
    maxCost: m['guest.admin.maxCost'](),
    alert: m['guest.admin.alert'](),
    submit: m['guest.admin.submit'](),
    purchase: m['guest.admin.purchase'](),
    login: m['guest.admin.login'](),
    paused: m['guest.admin.paused'](),
    days: m['guest.admin.days'](),
    concurrency: m['guest.admin.concurrency'](),
    zone: m['guest.admin.zone'](),
    challenge: m['guest.admin.challenge'](),
    siteKey: m['guest.admin.siteKey'](),
  };
}

type FieldKey = keyof (Campaign & Policy);
const campaignGroups: { title: () => string; keys: (keyof Campaign)[] }[] = [
  {
    title: m['guest.admin.basic_group'],
    keys: ['name', 'status', 'start', 'end'],
  },
  {
    title: m['guest.admin.scope_group'],
    keys: [
      'daily',
      'n',
      'ip',
      'quantity',
      'tools',
      'models',
      'specs',
      'dayCount',
    ],
  },
  {
    title: m['guest.admin.budget_group'],
    keys: ['budget', 'dayBudget', 'maxCost', 'alert'],
  },
];
const policyGroups: { title: () => string; keys: (keyof Policy)[] }[] = [
  {
    title: m['guest.admin.access_group'],
    keys: ['submit', 'purchase', 'login', 'paused'],
  },
  {
    title: m['guest.admin.session_group'],
    keys: ['days', 'concurrency', 'zone'],
  },
  {
    title: m['guest.admin.site_group'],
    keys: ['budget', 'challenge', 'siteKey'],
  },
];

function Field({
  name,
  value,
  change,
  locked,
}: {
  name: FieldKey;
  value: Campaign[keyof Campaign] | Policy[keyof Policy];
  change: (value: unknown) => void;
  locked: boolean;
}) {
  const label = labels()[name];
  if (typeof value === 'boolean') {
    return (
      <label className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
        <span>{label}</span>
        <Switch
          size="sm"
          checked={value}
          disabled={locked}
          onCheckedChange={change}
        />
      </label>
    );
  }

  const selectClass =
    'border-input bg-background h-9 w-full rounded-lg border px-2 text-sm';
  const time = name === 'start' || name === 'end';
  const currency =
    name === 'budget' || name === 'dayBudget' || name === 'maxCost';
  const statuses = locked
    ? (['active', 'paused', 'ended'] as const)
    : (['draft', 'active', 'paused', 'ended'] as const);
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {name === 'status' ? (
        <select
          disabled
          className={selectClass}
          value={String(value)}
          onChange={(e) => change(e.target.value)}
        >
          {statuses.map((status) => (
            <option key={status} value={status}>
              {activityStatus(status)}
            </option>
          ))}
        </select>
      ) : name === 'challenge' ? (
        <select
          className={selectClass}
          value={String(value)}
          onChange={(e) => change(e.target.value)}
        >
          <option value="off">{m['guest.admin.off']()}</option>
          <option value="first">{m['guest.admin.first']()}</option>
          <option value="always">{m['guest.admin.always']()}</option>
        </select>
      ) : Array.isArray(value) ? (
        <Input
          defaultValue={value.join(', ')}
          onChange={(e) =>
            change(
              e.target.value
                .split(',')
                .map((entry) => entry.trim())
                .filter(Boolean)
            )
          }
        />
      ) : (
        <Input
          type={
            time
              ? 'datetime-local'
              : typeof value === 'number'
                ? 'number'
                : 'text'
          }
          value={time ? String(value).slice(0, 16) : value}
          onChange={(e) => {
            const input = e.target.value;
            change(
              time && input
                ? input + ':00.000Z'
                : typeof value === 'number'
                  ? Number(input)
                  : input
            );
          }}
        />
      )}
      {time && (
        <span className="text-muted-foreground text-xs">
          {m['guest.admin.local_time']({ time: formatDateTime(String(value)) })}
        </span>
      )}
      {currency && (
        <span className="text-muted-foreground text-xs tabular-nums">
          {money(Number(value))}
        </span>
      )}
    </label>
  );
}

export function CampaignForm({
  activity,
  save,
  close,
  busy,
}: {
  activity: Activity;
  save: (activity: Activity) => void;
  close: () => void;
  busy: boolean;
}) {
  const { id, revision, ...initial } = activity;
  const [draft, setDraft] = useState(initial);
  const valid = campaignSchema.safeParse(draft);
  const locked = revision > 0 && initial.status !== 'draft';
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && valid.success)
          save({
            id,
            revision,
            ...valid.data,
            status: revision === 0 ? 'draft' : activity.status,
          });
      }}
    >
      {campaignGroups.map(({ title, keys }) => (
        <fieldset
          key={keys[0]}
          className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2"
        >
          <legend className="px-1 text-sm font-semibold">{title()}</legend>
          {keys.map((name) => (
            <Field
              key={name}
              name={name}
              value={draft[name]}
              change={(value) =>
                setDraft((current) => ({ ...current, [name]: value }))
              }
              locked={locked}
            />
          ))}
        </fieldset>
      ))}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          {m['guest.admin.cancel']()}
        </Button>
        <Button type="submit" disabled={busy || !valid.success}>
          {m['guest.admin.save']()}
        </Button>
      </DialogFooter>
      {!valid.success && <FieldError path={valid.error.issues[0]?.path[0]} />}
    </form>
  );
}

function FieldError({ path }: { path: PropertyKey | undefined }) {
  const fieldLabels: Record<string, string> = labels();
  return (
    <p className="text-destructive text-sm" role="alert">
      {m['guest.admin.invalid']()} {fieldLabels[String(path)] ?? ''}
    </p>
  );
}

export function PolicyForm({
  policy,
  save,
  busy,
}: {
  policy: GuestPolicy;
  save: (policy: GuestPolicy) => void;
  busy: boolean;
}) {
  const { revision, ...initial } = policy;
  const [draft, setDraft] = useState<Policy>(
    revision ? initial : { ...initial, challenge: 'first' }
  );
  const valid = policySchema.safeParse(draft);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && valid.success) save({ revision, ...valid.data });
      }}
    >
      {policyGroups.map(({ title, keys }) => (
        <Card key={keys[0]}>
          <CardHeader>
            <CardTitle>{title()}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {keys.map((name) => (
              <Field
                key={name}
                name={name}
                value={draft[name]}
                change={(value) =>
                  setDraft((current) => ({ ...current, [name]: value }))
                }
                locked={false}
              />
            ))}
          </CardContent>
        </Card>
      ))}
      <Button type="submit" disabled={busy || !valid.success}>
        {m['guest.admin.save']()}
      </Button>
      {!valid.success && <FieldError path={valid.error.issues[0]?.path[0]} />}
    </form>
  );
}
