import { useId, useState, type ComponentProps } from 'react';

import {
  localizeBilingualText,
  localizedActivityName,
} from '@/lib/activity-admin';
import { ApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export { localizeBilingualText, localizedActivityName };

export function StatusBadge({
  state,
  label,
}: {
  state: string;
  label: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium',
        'before:size-1.5 before:shrink-0 before:rounded-full before:bg-current',
        ['active', 'enabled', 'detecting'].includes(state)
          ? 'bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
          : ['scheduled', 'waiting'].includes(state)
            ? 'bg-blue-500/12 text-blue-800 dark:text-blue-300'
            : ['paused', 'day', 'cap', 'disabled'].includes(state)
              ? 'bg-amber-500/12 text-amber-900 dark:text-amber-300'
              : state === 'unavailable'
                ? 'bg-red-500/12 text-red-800 dark:text-red-300'
                : 'bg-muted text-muted-foreground'
      )}
    >
      {label}
    </span>
  );
}

export const activityDrawer =
  'top-0 right-0 left-auto flex h-dvh max-h-dvh w-full max-w-full translate-x-0 translate-y-0 flex-col overflow-y-auto rounded-none border-y-0 border-r-0 p-4 sm:max-w-xl sm:p-6';

export const activityUtc = (value: string) =>
  Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
    : '—';
export const activityPeriod = (c: { start: string; end: string }) =>
  c.end
    ? `${activityUtc(c.start)} – ${activityUtc(c.end)}`
    : `${m['ops.v2.ongoing']()} · ${activityUtc(c.start)}`;

export function ActivityDateInput({
  value,
  change,
  step = '0.001',
  'aria-describedby': description,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  value: string;
  change: (iso: string) => void;
}) {
  const previewId = useId();
  const time = Date.parse(value);
  const valid = Number.isFinite(time);
  const local = valid
    ? new Date(time - new Date(time).getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, -1)
    : '';
  return (
    <>
      <Input
        {...props}
        type="datetime-local"
        aria-describedby={
          [description, valid ? previewId : undefined]
            .filter(Boolean)
            .join(' ') || undefined
        }
        step={step}
        value={local}
        onChange={(event) => {
          const time = Date.parse(event.target.value);
          change(Number.isFinite(time) ? new Date(time).toISOString() : '');
        }}
      />
      {valid && (
        <span
          id={previewId}
          className="text-muted-foreground block text-xs break-words tabular-nums"
        >
          {m['ops.v5.timePreview']({
            beijing: new Date(time + 8 * 3_600_000)
              .toISOString()
              .slice(0, 19)
              .replace('T', ' '),
            utc: new Date(time).toISOString().slice(0, 19).replace('T', ' '),
          })}
        </span>
      )}
    </>
  );
}

type Confirmation = {
  title: string;
  confirmLabel?: string;
  name?: string;
  summary?: string[];
  warning?: string;
  destructive?: boolean;
  option?: { label: string; initial: boolean; hint?: string };
  run: (checked: boolean) => Promise<unknown>;
  message?: (error: unknown) => string;
};

export function useActivityConfirmation() {
  const [request, ask] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const confirm = (next?: Confirmation) => {
    setError('');
    setChecked(next?.option?.initial ?? false);
    ask(next);
  };
  const dialog = (
    <Dialog
      open={!!request}
      onOpenChange={(open) => {
        if (!open && !busy) confirm();
      }}
    >
      {request && (
        <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
          <DialogHeader className="pr-6">
            <DialogTitle>{request.title}</DialogTitle>
            {(request.name || request.warning) && (
              <DialogDescription className="break-words">
                {request.name ?? request.warning}
              </DialogDescription>
            )}
          </DialogHeader>
          {request.summary && (
            <ul className="space-y-1 text-sm break-words">
              {request.summary.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          )}
          {request.warning && request.name && (
            <p className="text-sm">{request.warning}</p>
          )}
          {request.option && (
            <div className="space-y-1 text-sm">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={checked}
                  disabled={busy}
                  onChange={(event) => setChecked(event.target.checked)}
                />
                {request.option.label}
              </label>
              {request.option.hint && (
                <p className="text-muted-foreground pl-6 text-xs">
                  {request.option.hint}
                </p>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => confirm()}>
              {m['guest.admin.cancel']()}
            </Button>
            <Button
              variant={request.destructive ? 'destructive' : 'default'}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  await request.run(checked);
                  confirm();
                } catch (error) {
                  setError(
                    request.message?.(error) ?? m['ops.v5.requestFailed']()
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              {request.confirmLabel ?? request.title}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
  return { confirm, dialog };
}

export const activityErrorCode = (error: unknown) =>
  error instanceof ApiError ? error.message : '';
