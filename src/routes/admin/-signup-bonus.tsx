import { useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import { signupKeys, signupSchema, signupValues } from '@/lib/activity-admin';
import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';

import { ActivityDateInput, activityErrorCode } from './-activity-ui';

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
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: (input: ReturnType<typeof signupValues>) =>
      apiPost('/api/admin/config', input),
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
  const [values] = useState(() => signupValues(config));
  const form = useForm({
    defaultValues: values,
    onSubmit: ({ value }) => {
      if (!write || !signupSchema.safeParse(value).success) return;
      const input = { ...value };
      for (const name of windowFields) {
        if (input[name]) input[name] = new Date(input[name]).toISOString();
      }
      mutation.mutate(input);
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
      <p className="text-muted-foreground text-sm">{m['ops.auto']()}</p>
      <form.Field name="initial_credits_enabled">
        {(f) => (
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!write || mutation.isPending}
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
                disabled={!write || mutation.isPending}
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
                disabled={!write || mutation.isPending}
                value={field.state.value}
                change={field.handleChange}
                onBlur={field.handleBlur}
              />
            </Field>
          )}
        </form.Field>
      ))}
      {mutation.error && (
        <p role="alert" className="text-destructive">
          {signupError(mutation.error)}
        </p>
      )}
      {write && (
        <form.Subscribe selector={(s) => s.values}>
          {(value) => {
            const parsed = signupSchema.safeParse(value);
            return parsed.success ? (
              <Button disabled={mutation.isPending} type="submit">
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
    </form>
  );
}
