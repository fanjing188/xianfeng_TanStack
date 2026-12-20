import { useId, useState, type ChangeEvent } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { ApiError, apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const googleTrafficEndpoint = '/api/traffic-google';
export type GoogleTrafficProvider = 'gsc' | 'ga4';

const maxFileBytes = 64 * 1024;
const maxSettingLength = 255;
const blankValues = { clientId: '', clientSecret: '', property: '' };
const credentialPattern = /^[!-~]+$/;
const webCredential = z
  .string()
  .trim()
  .max(maxSettingLength)
  .regex(credentialPattern);
const webClient = z.object({
  web: z.object({
    client_id: webCredential,
    client_secret: webCredential,
    redirect_uris: z.array(z.string()),
  }),
});

function isSearchProperty(value: string) {
  if (value.startsWith('sc-domain:')) {
    return /^sc-domain:[a-z\d-]+(?:\.[a-z\d-]+)*$/i.test(value);
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && value === `${url.origin}/`;
  } catch {
    return false;
  }
}

export function TrafficGoogleForm({
  provider,
  origin,
  editing,
  onCancel,
  onSaved,
}: {
  provider: GoogleTrafficProvider;
  origin: string;
  editing: boolean;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const fileId = useId();
  const fileHintId = useId();
  const callback = `${origin}${googleTrafficEndpoint}/callback`;
  const isGsc = provider === 'gsc';
  const propertyHint = isGsc
    ? m['admin.traffic.connections.form.propertyGscHint']()
    : m['admin.traffic.connections.form.propertyGa4Hint']();
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const credentialError =
    m['admin.traffic.connections.form.invalidCredential']();
  const credential = z
    .string()
    .trim()
    .max(maxSettingLength, credentialError)
    .regex(credentialPattern, credentialError);
  const schema = z.object({
    clientId: credential,
    clientSecret: credential,
    property: z
      .string()
      .trim()
      .max(maxSettingLength, propertyHint)
      .refine(
        isGsc ? isSearchProperty : (value) => /^[1-9]\d{0,19}$/.test(value),
        propertyHint
      ),
  });
  const form = useForm({
    defaultValues: blankValues,
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      setError('');
      try {
        // Do not put the credentials in React Query's mutation cache.
        const input = schema.parse(value);
        const result = await apiPost<{ ok: true }>(googleTrafficEndpoint, {
          action: 'configure',
          provider,
          ...input,
        });
        if (result?.ok !== true)
          throw new Error('google_configuration_unconfirmed');
      } catch (error) {
        setError(
          error instanceof ApiError &&
            (error.httpStatus === 401 || error.httpStatus === 403)
            ? m['admin.traffic.connections.form.permission']()
            : m['admin.traffic.connections.form.saveError']()
        );
        form.setFieldValue('clientSecret', '');
        return;
      }
      setRefreshing(true);
      form.reset();
      void onSaved();
    },
  });

  async function importClient(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setError('');
    form.setFieldValue('clientId', '', { dontUpdateMeta: true });
    form.setFieldValue('clientSecret', '', { dontUpdateMeta: true });
    if (
      file.size === 0 ||
      file.size > maxFileBytes ||
      !/\.json$/i.test(file.name) ||
      (file.type !== '' && file.type !== 'application/json')
    ) {
      setError(m['admin.traffic.connections.form.fileLimit']());
      return;
    }
    setImporting(true);
    try {
      const result = webClient.safeParse(JSON.parse(await file.text()));
      if (!result.success) {
        setError(m['admin.traffic.connections.form.fileInvalid']());
        return;
      }
      const { client_id, client_secret, redirect_uris } = result.data.web;
      if (!redirect_uris.includes(callback)) {
        setError(m['admin.traffic.connections.form.fileCallback']());
        return;
      }
      form.setFieldValue('clientId', client_id);
      form.setFieldValue('clientSecret', client_secret);
    } catch {
      setError(m['admin.traffic.connections.form.fileInvalid']());
    } finally {
      setImporting(false);
    }
  }

  return (
    <form
      className="mt-3 space-y-3 border-t pt-3"
      method="post"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (!importing && !refreshing && !form.state.isSubmitting) {
          void form.handleSubmit();
        }
      }}
    >
      {editing && (
        <p className="text-muted-foreground text-sm">
          {m['admin.traffic.connections.form.editHint']()}
        </p>
      )}
      <p className="text-muted-foreground text-sm">
        {m['admin.traffic.connections.form.callback']()}
        <code className="bg-muted text-foreground mt-1 block rounded p-2 text-xs wrap-anywhere">
          {callback}
        </code>
      </p>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => (
          <fieldset
            className="min-w-0 space-y-3"
            disabled={submitting || importing || refreshing}
          >
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor={fileId}>
                {m['admin.traffic.connections.form.file']()}
              </label>
              <Input
                id={fileId}
                aria-describedby={fileHintId}
                type="file"
                accept="application/json,.json"
                onChange={(event) => void importClient(event)}
              />
              <p id={fileHintId} className="text-muted-foreground text-xs">
                {m['admin.traffic.connections.form.fileHint']()}
              </p>
            </div>
            <form.Field name="clientId">
              {(field) => (
                <TextField
                  field={field}
                  label={m['admin.traffic.connections.form.clientId']()}
                  autoComplete="off"
                />
              )}
            </form.Field>
            <form.Field name="clientSecret">
              {(field) => (
                <TextField
                  field={field}
                  label={m['admin.traffic.connections.form.clientSecret']()}
                  type="password"
                  autoComplete="new-password"
                />
              )}
            </form.Field>
            <div className="space-y-1">
              <form.Field name="property">
                {(field) => (
                  <TextField
                    field={field}
                    label={
                      isGsc
                        ? m['admin.traffic.connections.form.propertyGsc']()
                        : m['admin.traffic.connections.form.propertyGa4']()
                    }
                    autoComplete="off"
                  />
                )}
              </form.Field>
              <p className="text-muted-foreground text-xs">{propertyHint}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm">
                {submitting || refreshing
                  ? m['admin.traffic.connections.form.saving']()
                  : m['admin.traffic.connections.form.save']()}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onCancel}
              >
                {m['common.confirm.cancel']()}
              </Button>
            </div>
          </fieldset>
        )}
      </form.Subscribe>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </form>
  );
}
