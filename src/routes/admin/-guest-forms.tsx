import { useState } from 'react';

import { tDynamic } from '@/core/i18n/dynamic';
import {
  campaignSchema,
  defaults,
  policySchema,
  type Campaign,
  type Policy,
} from '@/lib/guest-policy';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

import {
  submittedType,
  TypeContext,
  type ActivityType,
} from './-activity-types';
import { ActivityDateInput } from './-activity-ui';
import { type Activity, type GuestPolicy } from './-guest-shared';

function labels() {
  return {
    name: m['guest.admin.name'](),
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
    totalCount: tDynamic('ops.v5.totalUses'),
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

type FieldKey = Exclude<keyof (Campaign & Policy), 'status'>;
const campaignGroups: {
  title: () => string;
  keys: Exclude<keyof Campaign, 'status'>[];
}[] = [
  {
    title: m['guest.admin.basic_group'],
    keys: ['name', 'start', 'end'],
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
      'totalCount',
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
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {time ? (
        <ActivityDateInput
          aria-label={label}
          disabled={locked && name === 'start'}
          value={String(value)}
          change={change}
          required
        />
      ) : currency ? (
        <DollarField label={label} cents={Number(value)} change={change} />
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
          type={typeof value === 'number' ? 'number' : 'text'}
          placeholder={
            name === 'name' ? m['ops.bilingual_name_hint']() : undefined
          }
          value={Number.isNaN(value) ? '' : (value ?? '')}
          onChange={(e) =>
            change(
              typeof value === 'number'
                ? e.target.valueAsNumber
                : e.target.value
            )
          }
        />
      )}
    </label>
  );
}

function DollarField({
  label,
  cents,
  change,
}: {
  label: string;
  cents: number;
  change: (cents: number) => void;
}) {
  const [value, setValue] = useState((cents / 100).toFixed(2));
  const valid = Number.isSafeInteger(cents);
  return (
    <>
      <Input
        type="text"
        aria-label={label}
        inputMode="decimal"
        value={value}
        required
        aria-invalid={!valid}
        onChange={(event) => {
          const raw = event.target.value;
          setValue(raw);
          const normalized = raw.trim().replace(',', '.');
          if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) {
            change(NaN);
            return;
          }
          const [dollars, fractional = ''] = normalized.split('.');
          const amount =
            Number(dollars) * 100 + Number(fractional.padEnd(2, '0'));
          change(Number.isSafeInteger(amount) ? amount : NaN);
        }}
      />
      <span className="text-muted-foreground text-xs tabular-nums">
        {valid
          ? m['ops.v5.centsValue']({ cents })
          : m['ops.v5.invalidDollar']()}
      </span>
    </>
  );
}

export function CampaignForm({
  activity,
  activityType,
  save,
  close,
  busy,
}: {
  activity: Activity & { typeId?: string };
  activityType?: ActivityType;
  save: (activity: Activity & { typeId?: string }) => void;
  close: () => void;
  busy: boolean;
}) {
  const { id, revision, typeId, ...initial } = activity;
  const [draft, setDraft] = useState(initial);
  const [lasting, setLasting] = useState(!initial.end);
  const valid = campaignSchema.safeParse(draft);
  const locked = revision > 0 && initial.status !== 'draft';
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && valid.success && (lasting || draft.end))
          save({
            id,
            revision,
            ...valid.data,
            ...submittedType(typeId),
            status: revision === 0 ? 'draft' : activity.status,
          });
      }}
    >
      <TypeContext type={activityType} id={typeId} />
      {campaignGroups.map(({ title, keys }) => (
        <fieldset
          key={keys[0]}
          className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2"
        >
          <legend className="px-1 text-sm font-semibold">{title()}</legend>
          {keys[0] === 'name' && (
            <label className="flex flex-wrap gap-3 text-sm sm:col-span-2">
              <span>{tDynamic('ops.v5.period')}</span>
              <select
                value={lasting ? 'ongoing' : 'limited'}
                onChange={(e) => {
                  const next = e.target.value === 'ongoing';
                  setLasting(next);
                  setDraft((c) => ({
                    ...c,
                    end: next
                      ? ''
                      : new Date(
                          Math.max(Date.now(), Date.parse(c.start) || 0) +
                            604_800_000
                        ).toISOString(),
                  }));
                }}
              >
                <option value="ongoing">{m['ops.ongoing']()}</option>
                <option value="limited">{tDynamic('ops.v5.limited')}</option>
              </select>
            </label>
          )}
          {keys
            .filter(
              (name) =>
                (name !== 'end' || !lasting) &&
                (name !== 'totalCount' || draft.totalCount !== undefined)
            )
            .map((name) => (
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
        <Button
          type="submit"
          disabled={busy || !valid.success || (!lasting && !draft.end)}
        >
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
  canWrite = true,
}: {
  policy: GuestPolicy;
  save: (policy: GuestPolicy) => void;
  busy: boolean;
  canWrite?: boolean;
}) {
  const { revision, ...initial } = policy;
  const [draft, setDraft] = useState<Policy>({
    ...defaults,
    ...initial,
    challenge: revision ? (initial.challenge ?? defaults.challenge) : 'first',
  });
  const valid = policySchema.safeParse(draft);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (canWrite && !busy && valid.success)
          save({ revision, ...valid.data });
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
      {canWrite && (
        <Button type="submit" disabled={busy || !valid.success}>
          {m['guest.admin.save']()}
        </Button>
      )}
      {!valid.success && <FieldError path={valid.error.issues[0]?.path[0]} />}
    </form>
  );
}
