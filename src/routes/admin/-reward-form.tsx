import { useState } from 'react';
import { useForm } from '@tanstack/react-form';

import { tDynamic } from '@/core/i18n/dynamic';
import { rewardConfig, type Reward, type RewardConfig } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  activityTypeId,
  rewardResetOffsets,
  rewardTypeDefaults,
  storedActivityType,
  submittedType,
  TypeContext,
  type ActivityType,
} from './-activity-types';
import { ActivityDateInput } from './-activity-ui';

const label = (key: string) => tDynamic('rewards.' + key);
export function RewardForm({
  initialKind,
  original,
  activityType,
  activityTypes,
  copy,
  save,
  pending,
}: {
  initialKind: RewardConfig['kind'];
  original?: Reward;
  activityType?: ActivityType;
  activityTypes: ReadonlyMap<string, ActivityType>;
  copy: boolean;
  save: (c: RewardConfig & { typeId?: string }) => void;
  pending: boolean;
}) {
  const storedType = original && storedActivityType(original);
  const typeId = storedType ?? activityType?.id;
  const [initial] = useState<RewardConfig>(() => {
    const start = new Date().toISOString(),
      end = new Date(Date.now() + 7 * 86400000).toISOString();
    const base: RewardConfig = {
      kind: initialKind,
      en: '',
      zh: '',
      descriptionEn: '',
      descriptionZh: '',
      image: '',
      start,
      end,
      offset: 480,
      sort: 0,
      expiry: 'today',
      days: 7,
      until: '',
      amount: 1,
      dailyCap: 10,
      totalCap: 100,
    };
    if (!original) {
      const presets = rewardTypeDefaults.safeParse(activityType?.defaults);
      if (presets.success) {
        Object.assign(base, presets.data);
        if (base.expiry === 'fixed') base.until = end;
      }
    }
    if (original)
      for (const key of Object.keys(base) as (keyof RewardConfig)[])
        Object.assign(base, { [key]: original[key] });
    if (copy)
      Object.assign(base, {
        start,
        end: original?.end === '' ? '' : end,
        until: base.expiry === 'fixed' ? end : '',
      });
    return base;
  });
  const locked = original && original.status !== 'draft' && !copy;
  const kindLocked = !!storedType || (!original && !!activityType) || locked;
  const [error, setError] = useState(false);
  const [customOffset, setCustomOffset] = useState(
    !rewardResetOffsets.some(([value]) => value === initial.offset)
  );
  const form = useForm({
    defaultValues: initial,
    onSubmit: ({ value }) => {
      const result = rewardConfig.safeParse(value);
      setError(!result.success);
      if (result.success) save({ ...result.data, ...submittedType(typeId) });
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Subscribe selector={(s) => s.values.kind}>
        {(kind) => {
          const displayedId =
            !kindLocked && original ? activityTypeId({}, kind) : typeId;
          return (
            <TypeContext
              type={displayedId ? activityTypes.get(displayedId) : activityType}
              id={displayedId}
            />
          );
        }}
      </form.Subscribe>
      <p className="text-muted-foreground text-sm">{m['rewards.notice']()}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['kind', 'expiry'] as const).map((name) => (
          <form.Field key={name} name={name}>
            {(f) => (
              <label className="grid gap-2 text-sm">
                {label(name)}
                <select
                  name={name}
                  aria-label={label(name)}
                  className="bg-background h-9 rounded-md border px-2"
                  disabled={name === 'kind' && kindLocked}
                  value={f.state.value}
                  onChange={(e) =>
                    f.handleChange(e.target.value as typeof f.state.value)
                  }
                >
                  {(name === 'kind'
                    ? ['daily', 'once']
                    : ['today', 'days', 'fixed', 'forever']
                  ).map((v) => (
                    <option key={v} value={v}>
                      {label(v)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </form.Field>
        ))}
        {(['en', 'zh', 'descriptionEn', 'descriptionZh', 'image'] as const).map(
          (name) => (
            <form.Field key={name} name={name}>
              {(field) => (
                <TextField
                  field={field}
                  label={label(name)}
                  required={name === 'zh' || name === 'en'}
                  placeholder={
                    name === 'image' ? '/images/rewards.webp' : undefined
                  }
                />
              )}
            </form.Field>
          )
        )}
        {(['amount', 'dailyCap', 'totalCap', 'sort', 'days'] as const).map(
          (name) => (
            <form.Subscribe key={name} selector={(s) => s.values.expiry}>
              {(expiry) =>
                name === 'days' && expiry !== 'days' ? null : (
                  <form.Field name={name}>
                    {(f) => (
                      <label className="grid gap-2 text-sm">
                        {label(name)}
                        <Input
                          name={name}
                          type="number"
                          required
                          min={name === 'sort' ? 0 : 1}
                          max={
                            name === 'sort'
                              ? 9999
                              : name === 'days'
                                ? 3650
                                : 1000000000
                          }
                          value={
                            Number.isFinite(f.state.value) ? f.state.value : ''
                          }
                          onChange={(e) =>
                            f.handleChange(e.target.valueAsNumber)
                          }
                        />
                      </label>
                    )}
                  </form.Field>
                )
              }
            </form.Subscribe>
          )
        )}
        <form.Field name="offset">
          {(field) => (
            <div className="grid min-w-0 gap-2 text-sm">
              <label className="grid gap-2">
                {label('offset')}
                <select
                  name="offset"
                  aria-label={label('offset')}
                  className="bg-background min-w-0 rounded-md border p-2"
                  disabled={locked}
                  value={customOffset ? 'custom' : field.state.value}
                  onChange={(event) => {
                    const value = event.target.value;
                    setCustomOffset(value === 'custom');
                    if (value !== 'custom') field.handleChange(Number(value));
                  }}
                >
                  {rewardResetOffsets.map(([value, title]) => (
                    <option key={value} value={value}>
                      {title()}
                    </option>
                  ))}
                  <option value="custom">{m['ops.v5.tzCustom']()}</option>
                </select>
              </label>
              {customOffset && (
                <label className="grid gap-1">
                  {m['ops.v5.tzCustom']()}
                  <Input
                    name="offsetMinutes"
                    type="number"
                    min="-720"
                    max="840"
                    step="1"
                    required
                    disabled={locked}
                    value={
                      Number.isFinite(field.state.value)
                        ? field.state.value
                        : ''
                    }
                    onChange={(event) =>
                      field.handleChange(event.target.valueAsNumber)
                    }
                  />
                </label>
              )}
              <span className="text-muted-foreground text-xs">
                {m['ops.v5.tzFixed']()}
              </span>
            </div>
          )}
        </form.Field>
        {(['start', 'end', 'until'] as const).map((name) => (
          <form.Subscribe
            key={name}
            selector={(s) => [s.values.kind, s.values.expiry] as const}
          >
            {([kind, expiry]) =>
              name === 'until' && expiry !== 'fixed' ? null : (
                <form.Field name={name}>
                  {(f) => (
                    <label className="grid min-w-0 gap-2 text-sm">
                      {label(name)}
                      <ActivityDateInput
                        name={name}
                        aria-label={label(name)}
                        required={
                          name !== 'end' ||
                          kind !== 'daily' ||
                          expiry === 'fixed'
                        }
                        disabled={name === 'start' && locked}
                        value={f.state.value}
                        change={f.handleChange}
                        onBlur={f.handleBlur}
                      />
                      {name === 'end' &&
                        kind === 'daily' &&
                        expiry !== 'fixed' && (
                          <span className="text-muted-foreground text-xs">
                            {tDynamic('ops.v5.optionalEnd')}
                          </span>
                        )}
                    </label>
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {m['rewards.invalid']()}
        </p>
      )}
      <Button disabled={pending} type="submit">
        {m['rewards.save']()}
      </Button>
    </form>
  );
}
