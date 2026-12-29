import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import {
  sameSignupSettings,
  signupFormValues,
  signupKeys,
  signupSchema,
} from '@/lib/activity-admin';
import { apiGet, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';

import {
  ActivityDateInput,
  activityErrorCode,
  useActivityConfirmation,
} from './-activity-ui';
import { activityError, v2 } from './-activity-v2';

const windowKeys = {
  initial_credits_start: m['ops.v5.signupStart'],
  initial_credits_end: m['ops.v5.signupEnd'],
};
const windowFields = Object.keys(windowKeys) as (keyof typeof windowKeys)[];

function signupError(error: unknown) {
  switch (activityErrorCode(error)) {
    case 'Invalid signup bonus':
      return m['ops.invalid']();
    default:
      return m['ops.v5.requestFailed']();
  }
}

export function SignupBonus({
  config,
  write,
  close,
}: {
  config: Record<string, string>;
  write: boolean;
  close: () => void;
}) {
  const endpoint = '/api/admin/activities-v2/signup';
  const client = useQueryClient();
  const confirmation = useActivityConfirmation();
  const mutation = useMutation({
    mutationFn: (input: {
      settings: ReturnType<typeof signupFormValues>;
      revision: number;
    }) => apiPost(endpoint, input),
    onSuccess: () => {
      toast.success(m['admin.settings.save_success']());
      close();
    },
    onSettled: () =>
      Promise.all(
        ['admin-config', 'admin-activity-types'].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      ),
  });
  const [values, setValues] = useState(() => signupFormValues(config));
  const [stale, setStale] = useState(false);
  const [reloading, setReloading] = useState(false);
  const conflict =
    stale || activityErrorCode(mutation.error) === 'signup_bonus_conflict';
  const form = useForm({
    defaultValues: values,
    onSubmit: async ({ value }) => {
      if (!write || conflict || !signupSchema.safeParse(value).success) return;
      const input = { ...value };
      for (const name of windowFields) {
        if (input[name]) input[name] = new Date(input[name]).toISOString();
      }
      try {
        const reviewed = await apiPost<{
          before: typeof input;
          after: typeof input;
          revision: number;
        }>(endpoint + '/preflight', { settings: input });
        if (!sameSignupSettings(values, reviewed.before)) {
          setStale(true);
          void client.invalidateQueries({ queryKey: ['admin-config'] });
          return;
        }
        confirmation.confirm({
          title: v2('signupConfirm'),
          confirmLabel: m['rewards.save'](),
          summary: signupKeys
            .filter((key) => reviewed.before[key] !== reviewed.after[key])
            .map(
              (key) =>
                `${tDynamic('admin.settings.fields.' + key)} ${reviewed.before[key] || '—'} → ${reviewed.after[key] || '—'}`
            ),
          run: () =>
            mutation.mutateAsync({
              settings: reviewed.after,
              revision: reviewed.revision,
            }),
          message: activityError,
        });
      } catch (error) {
        toast.error(activityError(error));
      }
    },
  });
  const reload = async () => {
    setReloading(true);
    try {
      const result = await apiGet<{ settings: typeof values }>(endpoint);
      const next = signupFormValues(result.settings);
      setValues(next);
      form.reset(next);
      mutation.reset();
      setStale(false);
      void client.invalidateQueries({ queryKey: ['admin-config'] });
    } catch (error) {
      toast.error(activityError(error));
    } finally {
      setReloading(false);
    }
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <p className="text-muted-foreground text-sm">{m['ops.auto']()}</p>
      <form.Field name="initial_credits_enabled">
        {(f) => (
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!write || mutation.isPending || reloading}
              checked={f.state.value === 'true'}
              onChange={(e) => f.handleChange(String(e.target.checked))}
            />
            {m['admin.settings.fields.initial_credits_enabled']()}
          </label>
        )}
      </form.Field>
      {signupKeys
        .filter(
          (name) =>
            name !== 'initial_credits_enabled' &&
            name !== 'initial_credits_start' &&
            name !== 'initial_credits_end'
        )
        .map((name) => (
          <form.Field name={name} key={name}>
            {(field) => (
              <TextField
                field={field}
                label={tDynamic('admin.settings.fields.' + name)}
                type={
                  name === 'initial_credits_description' ? 'text' : 'number'
                }
                disabled={!write || mutation.isPending || reloading}
              />
            )}
          </form.Field>
        ))}
      <p id="signup-window-help" className="text-muted-foreground text-sm">
        {m['ops.signup_window_help']()}
      </p>
      {windowFields.map((name) => (
        <form.Field name={name} key={name}>
          {(field) => (
            <Field>
              <FieldLabel htmlFor={name}>{windowKeys[name]()}</FieldLabel>
              <ActivityDateInput
                id={name}
                name={name}
                aria-describedby="signup-window-help"
                disabled={!write || mutation.isPending || reloading}
                value={field.state.value}
                change={field.handleChange}
                onBlur={field.handleBlur}
              />
            </Field>
          )}
        </form.Field>
      ))}
      {conflict && (
        <div role="alert" className="space-y-2 rounded-lg border p-3 text-sm">
          <p>{v2('staleSignup')}</p>
          <Button
            type="button"
            variant="outline"
            disabled={reloading}
            onClick={reload}
          >
            {v2('reloadSite')}
          </Button>
        </div>
      )}
      {mutation.error && !conflict && (
        <p role="alert" className="text-destructive">
          {signupError(mutation.error)}
        </p>
      )}
      {write && (
        <form.Subscribe selector={(s) => [s.values, s.isSubmitting] as const}>
          {([value, reviewing]) => {
            const parsed = signupSchema.safeParse(value);
            return parsed.success ? (
              <Button
                disabled={mutation.isPending || conflict || reviewing}
                type="submit"
              >
                {m['rewards.save']()}
              </Button>
            ) : (
              <p role="alert">
                {parsed.error.issues.some(
                  ({ path }) => path[0] === 'initial_credits_end'
                )
                  ? m['ops.signup_window_invalid']()
                  : m['ops.invalid']()}
              </p>
            );
          }}
        </form.Subscribe>
      )}
      {confirmation.dialog}
    </form>
  );
}
