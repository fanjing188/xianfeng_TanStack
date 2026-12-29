import { useEffect, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';

import { useCurrentLocale } from '@/core/i18n/navigation';
import { localizeBilingualText } from '@/lib/activity-admin';
import { activityTiming } from '@/lib/activity-expiry';
import { ApiError, apiGet, apiPost } from '@/lib/api-client';
import {
  packCommandSchema,
  packDraftBonuses,
  type PackCommand,
  type PackReport,
  type PackRow,
} from '@/lib/pack-promo';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import {
  activityTypeError,
  activityTypeId,
  activityTypesKey,
  packTypeDefaults,
  storedActivityType,
  submittedType,
  TypeContext,
  type ActivityType,
} from './-activity-types';
import {
  ActivityDateInput,
  activityDrawer,
  activityErrorCode,
  useActivityConfirmation,
} from './-activity-ui';

const endpoint = '/api/admin/pack-promos';
export const packReportOptions = queryOptions({
  queryKey: ['admin-pack-promos'],
  queryFn: () => apiGet<PackReport>(endpoint),
  refetchInterval: 30_000,
});

export function useActivityClock(controlledNow?: number) {
  const [now, setNow] = useState(Date.now);
  const controlled = controlledNow !== undefined;
  useEffect(() => {
    if (controlled) return;
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [controlled]);
  return controlledNow ?? now;
}

export function ExpiryWarning({ hours }: { hours: 24 | 72 | null }) {
  if (!hours) return null;
  return (
    <span className="w-fit rounded-full bg-amber-500/15 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-300">
      {hours === 24 ? m['ops.expiry24']() : m['ops.expiry72']()}
    </span>
  );
}

export function PackFigures({
  cap,
  held,
  spent,
}: Pick<PackRow, 'cap' | 'held' | 'spent'>) {
  return (
    <p className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-sm tabular-nums">
      <span>
        {m['ops.pack.cap']()} {cap}
      </span>
      <span>
        {m['ops.pack.held']()} {held}
      </span>
      <span>
        {m['ops.pack.spent']()} {spent}
      </span>
    </p>
  );
}

export function packRowState(row: PackRow, now: number) {
  const timing = activityTiming(
    row.status,
    row.status === 'draft' ? '' : row.end,
    now
  );
  const state = timing.archived
    ? 'ended'
    : row.status === 'active' && Date.parse(row.start) > now
      ? 'scheduled'
      : row.status;
  return { ...timing, state };
}

type Draft = {
  source: PackRow | null;
  editing: boolean;
  revision: number;
  activityType?: ActivityType;
};

function packError(error: unknown, action?: PackCommand['action']) {
  switch (activityErrorCode(error)) {
    case 'pack_promo_stale':
      return m['ops.pack.stale']();
    case 'pack_promo_overlap':
      return m['ops.pack.overlap']();
    case 'pack_promo_expired':
      return m['ops.pack.expired']();
    case 'pack_promo_invalid_transition':
      return m['ops.pack.transition']();
    case 'pack_promo_not_found':
      return m['ops.pack.notFound']();
    case 'pack_promo_budget_in_use':
      return action === 'delete'
        ? m['ops.pack.budgetInUse']()
        : m['ops.pack.insufficient']();
    case 'pack_promo_invalid':
      return m['ops.pack.invalid']();
    default:
      return activityTypeError(error) ?? m['ops.pack.error']();
  }
}
const whole = (value: string) => (/^\d+$/.test(value) ? Number(value) : NaN);
export const packProductName = (
  products: PackReport['products'] | undefined,
  id: string
) => products?.find((product) => product.id === id)?.name || id;
const utcText = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace('T', ' ')
    .replace(/(?:\.000)?Z$/, ' UTC');

function PackDraft({
  source,
  products,
  activityType,
  editing,
  revision,
  busy,
  close,
  save,
}: {
  source: PackRow | null;
  products: PackReport['products'];
  activityType?: ActivityType;
  editing: boolean;
  revision: number;
  busy: boolean;
  close: () => void;
  save: (cmd: PackCommand, typeId?: string) => void;
}) {
  const [invalid, setInvalid] = useState(false);
  const typeId = (source && storedActivityType(source)) || activityType?.id;
  const preset = packTypeDefaults.safeParse(activityType?.defaults).data;
  const [bonuses, setBonuses] = useState<Record<string, string>>(() =>
    packDraftBonuses(products, source?.bonuses, preset?.bonuses)
  );
  const [defaultValues] = useState(() => {
    return {
      name: source?.name ?? '',
      start: editing && source ? source.start : new Date().toISOString(),
      end:
        editing && source
          ? source.end
          : new Date(Date.now() + 7 * 86_400_000).toISOString(),
      cap: String(source?.cap ?? preset?.cap ?? 100),
    };
  });
  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (busy) return;
      const parsed = packCommandSchema.safeParse({
        action: 'create',
        revision,
        promo: {
          name: value.name,
          start: value.start,
          end: value.end,
          cap: whole(value.cap),
          bonuses: Object.fromEntries(
            products.map(({ id }) => [id, whole(bonuses[id] ?? '0')])
          ),
        },
      });
      if (
        !parsed.success ||
        parsed.data.action !== 'create' ||
        Date.parse(parsed.data.promo.end) <= Date.now()
      ) {
        setInvalid(true);
        return;
      }
      setInvalid(false);
      save(
        editing && source
          ? { ...parsed.data, action: 'update', id: source.id }
          : parsed.data,
        typeId
      );
    },
  });
  const fields = [
    ['name', m['ops.pack.name'](), 'text'],
    ['start', m['ops.pack.start'](), 'datetime-local'],
    ['end', m['ops.pack.end'](), 'datetime-local'],
    ['cap', m['ops.pack.cap'](), 'number'],
  ] as const;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <TypeContext type={activityType} id={typeId} />
      <p className="text-muted-foreground text-sm">
        {m['ops.pack.eligibility']()}
      </p>
      <p className="text-muted-foreground text-sm">{m['ops.pack.help']()}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([name, label, type]) => (
          <form.Field name={name} key={name}>
            {(field) =>
              type === 'datetime-local' ? (
                <label className="grid min-w-0 gap-2 text-sm">
                  {label}
                  <ActivityDateInput
                    name={name}
                    aria-label={label}
                    value={field.state.value}
                    change={field.handleChange}
                    disabled={busy}
                    required
                  />
                </label>
              ) : (
                <TextField
                  field={field}
                  label={label}
                  type={type}
                  placeholder={
                    name === 'name' ? m['ops.bilingual_name_hint']() : undefined
                  }
                  disabled={busy}
                  required
                />
              )
            }
          </form.Field>
        ))}
        {products.map(({ id, name }) => (
          <label className="grid min-w-0 gap-2 text-sm" key={id}>
            {name || id}
            <Input
              type="number"
              min={0}
              step={1}
              disabled={busy}
              value={bonuses[id] ?? '0'}
              onChange={(event) => {
                const value = event.target.value;
                setBonuses((current) => ({ ...current, [id]: value }));
              }}
            />
          </label>
        ))}
      </div>
      {invalid && (
        <p role="alert" className="text-destructive text-sm">
          {m['ops.pack.invalid']()}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {m['ops.pack.save']()}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          {m['ops.pack.cancel']()}
        </Button>
      </div>
    </form>
  );
}

export function usePackAdmin(
  enabled: boolean,
  write: boolean,
  activityTypes?: ReadonlyMap<string, ActivityType>
) {
  const locale = useCurrentLocale();
  const query = useQuery({ ...packReportOptions, enabled });
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>();
  const confirmation = useActivityConfirmation();
  const mutation = useMutation({
    mutationFn: ({
      command,
      typeId,
    }: {
      command: PackCommand;
      typeId?: string;
    }) => {
      const parsed = packCommandSchema.parse(command);
      return apiPost<PackReport>(
        endpoint,
        'promo' in parsed
          ? { ...parsed, promo: { ...parsed.promo, ...submittedType(typeId) } }
          : parsed
      );
    },
    onSuccess: async (report, { command }) => {
      await client.cancelQueries({ queryKey: packReportOptions.queryKey });
      client.setQueryData(packReportOptions.queryKey, report);
      if (command.action === 'create' || command.action === 'update')
        setDraft(undefined);
      await Promise.all([
        client.invalidateQueries({ queryKey: packReportOptions.queryKey }),
        client.invalidateQueries({ queryKey: ['public-config'] }),
        client.invalidateQueries({ queryKey: activityTypesKey }),
      ]);
    },
    onError: () =>
      client.invalidateQueries({ queryKey: packReportOptions.queryKey }),
  });
  const report = query.isSuccess ? query.data : undefined;
  const busy = mutation.isPending;
  const errorMessage = packError(
    mutation.error,
    mutation.variables?.command.action
  );
  const open = (
    source: PackRow | null,
    editing = false,
    activityType?: ActivityType
  ) => {
    if (
      !report?.products.length ||
      !write ||
      (editing && source?.status !== 'draft')
    )
      return;
    mutation.reset();
    setDraft({
      source,
      editing,
      revision: report.revision,
      activityType:
        activityType ??
        (source
          ? activityTypes?.get(activityTypeId(source, 'purchase'))
          : undefined),
    });
  };
  const change = async (
    action: 'publish' | 'pause' | 'end' | 'delete',
    row: PackRow
  ) => {
    if (!write || !report || busy || packRowState(row, Date.now()).archived)
      return;
    if (action === 'delete' && row.status !== 'draft') return;
    const run = () =>
      mutation.mutateAsync({
        command: { action, revision: report.revision, id: row.id },
      });
    mutation.reset();
    if (action === 'publish') {
      try {
        const review = await apiPost<{ blockers: string[] }>(
          endpoint + '/preflight',
          { action, revision: report.revision, id: row.id }
        );
        if (review.blockers.length) throw new ApiError(-1, review.blockers[0]);
      } catch (error) {
        toast.error(packError(error, action));
        return;
      }
    }
    confirmation.confirm({
      title:
        action === 'delete'
          ? m['ops.v5.deleteDraft']()
          : action === 'end'
            ? m['rewards.endAction']()
            : action === 'pause'
              ? m['rewards.pause']()
              : row.status === 'paused'
                ? m['ops.v2.resume']()
                : m['rewards.publish'](),
      name:
        localizeBilingualText(row.name, locale) || m['ops.unknownCampaign'](),
      summary: [
        `${utcText(row.start)} – ${utcText(row.end)}`,
        `${m['ops.pack.cap']()} ${row.cap}`,
        ...(action === 'publish' ? [m['ops.pack.eligibility']()] : []),
        ...Object.entries(row.bonuses)
          .filter(([, bonus]) => bonus > 0)
          .map(
            ([id, bonus]) => `${packProductName(report.products, id)} +${bonus}`
          ),
      ],
      warning:
        action === 'delete'
          ? m['ops.v5.deleteWarning']()
          : action === 'end'
            ? m['rewards.confirm']()
            : undefined,
      destructive: action !== 'publish',
      run,
      message: (error) => packError(error, action),
    });
  };
  const error = mutation.error && draft === undefined && (
    <p role="alert" className="text-destructive">
      {errorMessage}
    </p>
  );
  const dialogs = write && report && (
    <>
      <Dialog
        open={draft !== undefined}
        onOpenChange={(visible) => {
          if (!visible && !mutation.isPending) setDraft(undefined);
        }}
      >
        <DialogContent className={activityDrawer} aria-describedby={undefined}>
          <DialogTitle>
            {draft?.editing
              ? m['rewards.edit']()
              : draft?.source
                ? m['ops.pack.copyTitle']()
                : m['ops.pack.new']()}
          </DialogTitle>
          {mutation.error && (
            <p role="alert" className="text-destructive">
              {errorMessage}
            </p>
          )}
          {draft !== undefined && (
            <PackDraft
              key={`${draft.editing ? 'edit' : 'new'}-${draft.source?.id ?? 'blank'}`}
              source={draft.source}
              products={report.products}
              activityType={draft.activityType}
              editing={draft.editing}
              revision={draft.editing ? draft.revision : report.revision}
              busy={busy}
              close={() => {
                mutation.reset();
                setDraft(undefined);
              }}
              save={(command, typeId) => {
                if (write) mutation.mutate({ command, typeId });
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      {confirmation.dialog}
    </>
  );
  return { query, report, busy, open, change, dialogs, error };
}
