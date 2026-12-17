import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import { signupKeys, signupSchema, signupValues } from '@/lib/activity-admin';
import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';

export function SignupBonus({
  config,
  locked,
  write,
  close,
}: {
  config: Record<string, string>;
  locked: boolean;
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
        ['admin-config', 'public-config', 'admin-guest'].map((key) =>
          client.invalidateQueries({ queryKey: [key] })
        )
      ),
  });
  const values = signupValues(config);
  const form = useForm({
    defaultValues: locked
      ? {
          ...values,
          initial_credits_enabled: 'true',
          initial_credits_amount: '1',
        }
      : values,
    onSubmit: ({ value }) => {
      if (write && signupSchema.safeParse(value).success)
        mutation.mutate(value);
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
      {locked && (
        <p className="bg-muted rounded-lg p-3 text-sm">{m['ops.locked']()}</p>
      )}
      <form.Field name="initial_credits_enabled">
        {(f) => (
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!write || locked}
              checked={f.state.value === 'true'}
              onChange={(e) => f.handleChange(String(e.target.checked))}
            />
            {m['admin.settings.fields.initial_credits_enabled']()}
          </label>
        )}
      </form.Field>
      {signupKeys.slice(1).map((name) => (
        <form.Field name={name} key={name}>
          {(field) => (
            <TextField
              field={field}
              label={tDynamic('admin.settings.fields.' + name)}
              type={name === 'initial_credits_description' ? 'text' : 'number'}
              disabled={!write || (locked && name === 'initial_credits_amount')}
            />
          )}
        </form.Field>
      ))}
      {mutation.error && <p role="alert">{mutation.error.message}</p>}
      {write && (
        <form.Subscribe selector={(s) => s.values}>
          {(value) =>
            signupSchema.safeParse(value).success ? (
              <Button disabled={mutation.isPending} type="submit">
                {m['rewards.save']()}
              </Button>
            ) : (
              <p role="alert">{m['ops.invalid']()}</p>
            )
          }
        </form.Subscribe>
      )}
    </form>
  );
}
