import { useState } from 'react';
import { useForm } from '@tanstack/react-form';

import { tDynamic } from '@/core/i18n/dynamic';
import { rewardConfig, type Reward, type RewardConfig } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const label = (key: string) => tDynamic('rewards.' + key);
const local = (value: string) =>
  value
    ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 19)
    : '';
export function RewardForm({
  initialKind,
  original,
  copy,
  save,
  pending,
}: {
  initialKind: RewardConfig['kind'];
  original?: Reward;
  copy: boolean;
  save: (c: RewardConfig) => void;
  pending: boolean;
}) {
  const start = new Date().toISOString(),
    end = new Date(Date.now() + 7 * 86400000).toISOString();
  const initial: RewardConfig = {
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
  if (original)
    for (const key of Object.keys(initial) as (keyof RewardConfig)[])
      Object.assign(initial, { [key]: original[key] });
  if (copy)
    Object.assign(initial, {
      start,
      end,
      until: initial.expiry === 'fixed' ? end : '',
    });
  const locked = original && original.status !== 'draft' && !copy;
  const [error, setError] = useState(false);
  const form = useForm({
    defaultValues: initial,
    onSubmit: ({ value }) => {
      const result = rewardConfig.safeParse(value);
      setError(!result.success);
      if (result.success) save(result.data);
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
      <p className="text-muted-foreground text-sm">{m['rewards.notice']()}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['kind', 'expiry'] as const).map((name) => (
          <form.Field key={name} name={name}>
            {(f) => (
              <label className="grid gap-2 text-sm">
                {label(name)}
                <select
                  name={name}
                  className="bg-background h-9 rounded-md border px-2"
                  disabled={name === 'kind' && locked}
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
        {(
          ['amount', 'dailyCap', 'totalCap', 'sort', 'offset', 'days'] as const
        ).map((name) => (
          <form.Subscribe key={name} selector={(s) => s.values.expiry}>
            {(expiry) =>
              name === 'days' && expiry !== 'days' ? null : (
                <form.Field name={name}>
                  {(f) => (
                    <label className="grid gap-2 text-sm">
                      {label(name)}
                      <Input
                        name={name}
                        disabled={locked && name === 'offset'}
                        type="number"
                        required
                        min={name === 'offset' ? -720 : name === 'sort' ? 0 : 1}
                        max={
                          name === 'offset'
                            ? 840
                            : name === 'sort'
                              ? 9999
                              : name === 'days'
                                ? 3650
                                : 1000000000
                        }
                        value={
                          Number.isFinite(f.state.value) ? f.state.value : ''
                        }
                        onChange={(e) => f.handleChange(e.target.valueAsNumber)}
                      />
                    </label>
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
        ))}
        {(['start', 'end', 'until'] as const).map((name) => (
          <form.Subscribe key={name} selector={(s) => s.values.expiry}>
            {(expiry) =>
              name === 'until' && expiry !== 'fixed' ? null : (
                <form.Field name={name}>
                  {(f) => (
                    <label className="grid min-w-0 gap-2 text-sm">
                      {label(name)}
                      <Input
                        type="datetime-local"
                        name={name}
                        step={1}
                        required
                        disabled={name === 'start' && locked}
                        value={local(f.state.value)}
                        onChange={(e) =>
                          f.handleChange(
                            e.target.value
                              ? new Date(e.target.value).toISOString()
                              : ''
                          )
                        }
                      />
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
