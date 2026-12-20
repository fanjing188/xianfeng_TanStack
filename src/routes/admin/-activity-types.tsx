import { useId, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { tDynamic } from '@/core/i18n/dynamic';
import { useCurrentLocale } from '@/core/i18n/navigation';
import {
  activityEngines,
  type ActivityEngineKey,
} from '@/config/activity-engines';
import {
  builtinActivityTypeId,
  builtinActivityTypes,
  type ActivityEngineAccess,
  type ActivityTypeRecord,
  type ActivityTypesReport,
} from '@/lib/activity-types';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { apiGet, apiPost } from '@/lib/api-client';
import { guestActivityTypeDefaults } from '@/lib/guest-policy';
import { packActivityTypeDefaults, type PackReport } from '@/lib/pack-promo';
import { rewardActivityTypeDefaults } from '@/lib/rewards';
import { m } from '@/paraglide/messages.js';
import { DialogContent } from '@/blocks/admin-dialog';
import { TextField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import {
  activityDrawer,
  activityErrorCode,
  localizedActivityName,
  StatusBadge,
  useActivityConfirmation,
} from './-activity-ui';

const kindEngines = {
  guest: 'guest_trial',
  daily: 'daily_checkin',
  once: 'once_claim',
  purchase: 'pack_bonus',
  signup: 'signup_bonus',
} as const;
export type ActivityKind = keyof typeof kindEngines;
export type ActivityEngine = ActivityEngineKey;
type Engine = ActivityEngineAccess;
export type ActivityType = ActivityTypeRecord;
type TypeInput = {
  slug: string;
  nameZh: string;
  nameEn: string;
  descriptionZh: string;
  descriptionEn: string;
  defaultRiskLink: boolean;
  defaults: Record<string, unknown>;
};
type TypeCommand = { revision: number } & (
  | { action: 'create'; type: TypeInput & { engine: ActivityEngine } }
  | { action: 'update'; id: string; type: TypeInput }
  | { action: 'set_status'; id: string; status: ActivityType['status'] }
  | { action: 'delete'; id: string }
);

const endpoint = '/api/admin/activity-types';
export const activityTypesKey = ['admin-activity-types'] as const;
export const at = (key: string) => tDynamic('ops.types.' + key);
export const typeName = (
  type: Pick<ActivityType, 'nameZh' | 'nameEn'>,
  locale: string
) =>
  localizedActivityName(locale, type.nameEn, type.nameZh) ||
  at('unavailableType');
const builtinId = builtinActivityTypeId;

export function storedActivityType(item: object) {
  return 'typeId' in item && typeof item.typeId === 'string'
    ? item.typeId
    : undefined;
}

export function activityTypeId(item: object, kind: ActivityKind) {
  return storedActivityType(item) || builtinId(kindEngines[kind]);
}

export function submittedType(id: string | undefined) {
  // Built-ins are implicit on older deployments and in the current contract.
  return id && !id.startsWith('builtin:') ? { typeId: id } : {};
}

export function useActivityTypes(
  enabled: boolean,
  can: (permission: string) => boolean
) {
  const query = useQuery({
    queryKey: activityTypesKey,
    queryFn: () => apiGet<ActivityTypesReport>(endpoint),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
  const engines: Engine[] =
    query.data?.engines ??
    activityEngines.map((engine) => ({
      ...engine,
      canRead: can(engine.readPermission.replace(/^admin\./, '')),
      canWrite:
        engine.multiInstance &&
        can(engine.writePermission.replace(/^admin\./, '')) &&
        (engine.key !== 'pack_bonus' || can('promotions.read')),
    }));
  const items: ActivityType[] =
    query.data?.items ??
    builtinActivityTypes.filter((item) =>
      engines.some((engine) => engine.key === item.engine && engine.canRead)
    );
  const byId = new Map(items.map((item) => [item.id, item]));
  return { query, engines, items, byId };
}
type TypeRegistry = ReturnType<typeof useActivityTypes>;

export function typeRiskLabel(
  type: Pick<ActivityType, 'riskCapable' | 'defaultRiskLink'>
) {
  return at(
    !type.riskCapable
      ? 'riskUnsupported'
      : type.defaultRiskLink
        ? 'riskSuggested'
        : 'riskSupported'
  );
}

export function TypeContext({
  type,
  id,
}: {
  type?: ActivityType;
  id?: string;
}) {
  const locale = useCurrentLocale();
  if (!type && !id) return null;
  return (
    <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
      {at('currentType')} ·{' '}
      <strong>{type ? typeName(type, locale) : at('unavailableType')}</strong>
    </p>
  );
}

export function activityTypeError(error: unknown) {
  const code = activityErrorCode(error);
  if (
    [
      'activity_type_conflict',
      'activity_type_slug_taken',
      'activity_type_limit',
      'activity_type_not_found',
      'activity_type_builtin',
      'activity_type_in_use',
      'activity_type_risk_unsupported',
      'activity_type_disabled',
      'activity_type_engine_mismatch',
      'activity_type_invalid',
    ].includes(code)
  )
    return at(code);
  return undefined;
}

export const guestTypeDefaults = guestActivityTypeDefaults;
export const rewardResetOffsets = [
  [480, m['ops.v5.tzBeijing']],
  [0, m['ops.v5.tzUtc']],
  [-300, m['ops.v5.tzEastern']],
  [-480, m['ops.v5.tzPacific']],
  [540, m['ops.v5.tzTokyo']],
] as const;
export const rewardTypeDefaults = rewardActivityTypeDefaults;
export const packTypeDefaults = packActivityTypeDefaults;

type Preset = {
  key: string;
  label: string;
  format?: 'dollars' | 'text' | 'cycle' | 'expiry';
};
const guestPresets = (): Preset[] => [
  { key: 'n', label: m['guest.admin.n']() },
  { key: 'ip', label: m['guest.admin.ip']() },
  { key: 'daily', label: at('cycle'), format: 'cycle' },
  { key: 'quantity', label: m['guest.admin.quantity']() },
  { key: 'dayCount', label: m['guest.admin.dayCount']() },
  { key: 'totalCount', label: m['ops.v5.totalUses']() },
  { key: 'budget', label: m['guest.admin.budget'](), format: 'dollars' },
  { key: 'dayBudget', label: m['guest.admin.dayBudget'](), format: 'dollars' },
  { key: 'maxCost', label: m['guest.admin.maxCost'](), format: 'dollars' },
  { key: 'alert', label: m['guest.admin.alert']() },
];
const rewardPresets = (): Preset[] => [
  { key: 'amount', label: m['rewards.amount']() },
  { key: 'dailyCap', label: m['rewards.dailyCap']() },
  { key: 'totalCap', label: m['rewards.totalCap']() },
  { key: 'offset', label: at('offset') },
  { key: 'expiry', label: m['rewards.expiry'](), format: 'expiry' },
  { key: 'days', label: m['rewards.days']() },
  { key: 'descriptionZh', label: m['rewards.descriptionZh'](), format: 'text' },
  { key: 'descriptionEn', label: m['rewards.descriptionEn'](), format: 'text' },
  { key: 'image', label: m['rewards.image'](), format: 'text' },
];
const bonusPrefix = 'bonus:';
const packPresets = (products: PackReport['products']): Preset[] => [
  { key: 'cap', label: m['ops.pack.cap']() },
  ...products.map(({ id, name }) => ({
    key: bonusPrefix + id,
    label: name || id,
  })),
];
const presetsFor = (
  engine: ActivityEngine,
  products: PackReport['products']
) =>
  engine === 'guest_trial'
    ? guestPresets()
    : engine === 'pack_bonus'
      ? packPresets(products)
      : rewardPresets();
const selectClass =
  'bg-background min-h-9 w-full min-w-0 rounded-md border px-2 text-sm';
const slugPattern = /^[a-z][a-z0-9_-]{1,47}$/;
const stringKeys = new Set([
  'expiry',
  'descriptionZh',
  'descriptionEn',
  'image',
]);
const moneyKeys = new Set(['budget', 'dayBudget', 'maxCost']);

function readPresets(type: ActivityType, products: PackReport['products']) {
  const entries: Record<string, unknown> = type.defaults ?? {};
  const bonuses = packTypeDefaults.safeParse(entries).data?.bonuses;
  return Object.fromEntries(
    presetsFor(type.engine, products).flatMap(({ key, format }) => {
      const value = key.startsWith(bonusPrefix)
        ? bonuses?.[key.slice(bonusPrefix.length)]
        : entries[key];
      if (typeof value === 'number')
        return [[key, String(format === 'dollars' ? value / 100 : value)]];
      if (typeof value === 'string' || typeof value === 'boolean')
        return [[key, String(value)]];
      return [];
    })
  );
}

function parsePresets(
  engine: ActivityEngine,
  draft: Record<string, string>,
  products: PackReport['products'],
  initial?: ActivityType
) {
  const values = Object.fromEntries(
    Object.entries(draft)
      .filter(([, value]) => value !== '')
      .map(([key, value]) => [
        key,
        key === 'daily'
          ? value === 'true'
          : moneyKeys.has(key)
            ? /^\d+(?:\.\d{1,2})?$/.test(value)
              ? Math.round(Number(value) * 100)
              : NaN
            : stringKeys.has(key)
              ? value
              : Number(value),
      ])
  );
  const schema =
    engine === 'guest_trial'
      ? guestTypeDefaults
      : engine === 'pack_bonus'
        ? packTypeDefaults
        : rewardTypeDefaults;
  const bonusEntries = Object.entries(values)
    .filter(([key]) => key.startsWith(bonusPrefix))
    .map(([key, value]) => [key.slice(bonusPrefix.length), value]);
  const bonuses = bonusEntries.length
    ? Object.fromEntries(bonusEntries)
    : undefined;
  const candidate =
    engine === 'pack_bonus'
      ? {
          ...(values.cap !== undefined ? { cap: values.cap } : {}),
          ...(bonuses ? { bonuses } : {}),
        }
      : values;
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) return undefined;
  const next: Record<string, unknown> = { ...(initial?.defaults ?? {}) };
  for (const { key } of presetsFor(engine, products)) delete next[key];
  if (engine === 'pack_bonus') delete next.bonuses;
  return { ...next, ...parsed.data };
}

function TypeEditor({
  current,
  engines,
  packProducts,
  save,
  busy,
  error,
}: {
  current?: ActivityType;
  engines: Engine[];
  packProducts: PackReport['products'];
  save: (engine: ActivityEngine, input: TypeInput) => void;
  busy: boolean;
  error: unknown;
}) {
  const locale = useCurrentLocale();
  const offsetPresetId = useId();
  const [engineKey, setEngine] = useState(current?.engine ?? engines[0]?.key);
  const [rules, setRules] = useState<Record<string, string>>(() =>
    current ? readPresets(current, packProducts) : {}
  );
  const [slugTouched, touchSlug] = useState(!!current);
  const [invalid, setInvalid] = useState(false);
  const engine = engines.find(({ key }) => key === engineKey);
  const [defaultValues] = useState(() => ({
    nameZh: current?.nameZh ?? '',
    nameEn: current?.nameEn ?? '',
    descriptionZh: current?.descriptionZh ?? '',
    descriptionEn: current?.descriptionEn ?? '',
    slug: current?.slug ?? '',
    defaultRiskLink: current?.defaultRiskLink ?? false,
  }));
  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (!engine || busy) return;
      const defaults = parsePresets(engine.key, rules, packProducts, current);
      const nameZh = value.nameZh.trim(),
        nameEn = value.nameEn.trim();
      if (
        !defaults ||
        !slugPattern.test(value.slug) ||
        !nameZh ||
        !nameEn ||
        nameZh.length > 60 ||
        nameEn.length > 60 ||
        value.descriptionZh.trim().length > 300 ||
        value.descriptionEn.trim().length > 300
      ) {
        setInvalid(true);
        return;
      }
      setInvalid(false);
      save(engine.key, {
        ...value,
        nameZh,
        nameEn,
        defaultRiskLink: engine.riskCapable && value.defaultRiskLink,
        defaults,
      });
    },
  });
  if (!engine) return null;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <label className="grid gap-1 text-sm">
          {at('engine')}
          <select
            className={selectClass}
            value={engine.key}
            disabled={!!current}
            onChange={(event) => {
              setEngine(event.target.value as ActivityEngine);
              setRules({});
              setInvalid(false);
              form.setFieldValue('defaultRiskLink', false);
            }}
          >
            {engines.map((item) => (
              <option key={item.key} value={item.key}>
                {typeName(item, locale)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {(
            [
              'nameZh',
              'nameEn',
              'slug',
              'descriptionZh',
              'descriptionEn',
            ] as const
          ).map((key) => (
            <form.Field key={key} name={key}>
              {(field) =>
                key === 'nameEn' || key === 'slug' ? (
                  <label className="grid gap-1 text-sm">
                    {at(key)}
                    <Input
                      value={field.state.value}
                      required
                      autoComplete="off"
                      aria-invalid={
                        key === 'slug' &&
                        !!field.state.value &&
                        !slugPattern.test(field.state.value)
                      }
                      onBlur={field.handleBlur}
                      onChange={(event) => {
                        const value = event.target.value;
                        field.handleChange(value);
                        if (key === 'slug') touchSlug(true);
                        else if (!slugTouched)
                          form.setFieldValue(
                            'slug',
                            value
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '-')
                              .replace(/^[^a-z]+|-$/g, '')
                              .slice(0, 48)
                          );
                      }}
                    />
                    {key === 'slug' && (
                      <span
                        className={
                          field.state.value &&
                          !slugPattern.test(field.state.value)
                            ? 'text-destructive text-xs'
                            : 'text-muted-foreground text-xs'
                        }
                      >
                        {at('slugFormat')}
                      </span>
                    )}
                  </label>
                ) : (
                  <TextField
                    field={field}
                    label={at(key)}
                    required={key === 'nameZh'}
                  />
                )
              }
            </form.Field>
          ))}
        </div>
        {engine.riskCapable ? (
          <form.Field name="defaultRiskLink">
            {(field) => (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0"
                  checked={field.state.value}
                  onChange={(event) => field.handleChange(event.target.checked)}
                />
                {at('defaultRiskLink')}
              </label>
            )}
          </form.Field>
        ) : null}
        <datalist id={offsetPresetId}>
          {rewardResetOffsets.map(([offset, title]) => (
            <option key={offset} value={offset} label={title()} />
          ))}
        </datalist>
        <fieldset className="min-w-0 space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-semibold">
            {at('presets')}
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {presetsFor(engine.key, packProducts).map(
              ({ key, label, format }) => {
                if (key === 'days' && rules.expiry !== 'days') return null;
                const value = rules[key] ?? '';
                const change = (value: string) =>
                  setRules((previous) => ({ ...previous, [key]: value }));
                const options =
                  format === 'cycle'
                    ? [
                        ['false', at('fullCycle')],
                        ['true', at('dailyCycle')],
                      ]
                    : format === 'expiry'
                      ? ['today', 'days', 'fixed', 'forever'].map((key) => [
                          key,
                          tDynamic('rewards.' + key),
                        ])
                      : undefined;
                return (
                  <label className="grid min-w-0 gap-1 text-sm" key={key}>
                    {label}
                    {options ? (
                      <select
                        className={selectClass}
                        value={value}
                        onChange={(event) => {
                          change(event.target.value);
                          if (key === 'expiry')
                            setRules((previous) => ({
                              ...previous,
                              days: '',
                            }));
                        }}
                      >
                        <option value="">{at('unset')}</option>
                        {options.map(([key, name]) => (
                          <option key={key} value={key}>
                            {name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        value={value}
                        type={format === 'text' ? 'text' : 'number'}
                        step={format === 'dollars' ? '0.01' : undefined}
                        list={key === 'offset' ? offsetPresetId : undefined}
                        onChange={(event) => change(event.target.value)}
                      />
                    )}
                  </label>
                );
              }
            )}
          </div>
        </fieldset>
      </fieldset>
      {(invalid || !!error) && (
        <p role="alert" className="text-destructive text-sm">
          {invalid
            ? at('activity_type_invalid')
            : (activityTypeError(error) ?? at('saveFailed'))}
        </p>
      )}
      <Button type="submit" disabled={busy}>
        {m['guest.admin.save']()}
      </Button>
    </form>
  );
}

export function ActivityTypes({
  registry,
  packProducts = [],
  canCreate,
  createActivity,
}: {
  registry: TypeRegistry;
  packProducts?: PackReport['products'];
  canCreate: (item: ActivityType) => boolean;
  createActivity: (item: ActivityType) => void;
}) {
  const { query, engines, items } = registry;
  const locale = useCurrentLocale();
  const client = useQueryClient();
  const [editor, setEditor] = useState<{
    item?: ActivityType;
    revision: number;
  }>();
  const confirm = useActivityConfirmation();
  const capabilities = engines.filter(
    ({ multiInstance, canWrite }) => multiInstance && canWrite
  );
  const save = useMutation({
    mutationFn: (command: TypeCommand) =>
      apiPost<ActivityTypesReport>(endpoint, command),
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey: activityTypesKey });
      client.setQueryData(activityTypesKey, data);
      setEditor(undefined);
    },
  });
  const loadType = (item?: ActivityType) => {
    if (!query.data) return;
    save.reset();
    setEditor({ item, revision: query.data.revision });
  };
  const command = (item: ActivityType, action: 'set_status' | 'delete') => {
    if (!query.data) return;
    const { revision } = query.data;
    const status = item.status === 'active' ? 'disabled' : 'active';
    const label = at(
      action === 'delete'
        ? 'delete'
        : status === 'active'
          ? 'enable'
          : 'disable'
    );
    save.reset();
    confirm.confirm({
      title: label,
      name: typeName(item, locale),
      warning: at(
        action === 'delete'
          ? 'deleteHint'
          : status === 'active'
            ? 'enableHint'
            : 'disableHint'
      ),
      destructive: action === 'delete',
      run: () =>
        save.mutateAsync(
          action === 'delete'
            ? { action, revision, id: item.id }
            : { action, revision, id: item.id, status }
        ),
      message: (error) => activityTypeError(error) ?? at('saveFailed'),
    });
  };
  return (
    <div className="min-w-0 space-y-4">
      <section className="bg-card min-w-0 space-y-3 rounded-xl border p-4">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{at('engines')}</h2>
          {query.data && capabilities.length > 0 && (
            <Button size="sm" onClick={() => loadType()}>
              ＋ {at('new')}
            </Button>
          )}
        </header>
        <ul className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {engines.map((engine) => (
            <li
              key={engine.key}
              className="bg-muted/30 min-w-0 space-y-2 rounded-lg border p-3 text-sm"
            >
              <strong className="[overflow-wrap:anywhere]">
                {typeName(engine, locale)}
              </strong>
              <div className="flex flex-wrap gap-1">
                <StatusBadge
                  state={engine.riskCapable ? 'active' : 'unlinked'}
                  label={at(
                    engine.riskCapable ? 'riskCapable' : 'riskUnsupported'
                  )}
                />
                <StatusBadge
                  state="draft"
                  label={at(engine.multiInstance ? 'multiple' : 'singleton')}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>
      {query.isPending && (
        <p role="status" className="text-muted-foreground text-sm">
          {m['guest.admin.loading']()}
        </p>
      )}
      {query.isError && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert">
            {adminErrorMessage(query.error, m['ops.types.loadFallback']())}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            {m['rewards.refresh']()}
          </Button>
        </div>
      )}
      {(query.data ? [false, true] : [true]).map((builtin) => {
        const group = items.filter((item) => item.builtin === builtin);
        return (
          <section
            key={String(builtin)}
            className="bg-card min-w-0 divide-y rounded-xl border"
          >
            <header className="space-y-1 p-4">
              <h2 className="font-semibold">
                {at(builtin ? 'builtins' : 'custom')}
              </h2>
            </header>
            {!group.length && (
              <p className="text-muted-foreground p-4 text-sm">{at('empty')}</p>
            )}
            {group.map((item) => {
              const engine = engines.find(({ key }) => key === item.engine);
              const writable = query.data && !builtin && engine?.canWrite;
              const description =
                locale === 'zh' ? item.descriptionZh : item.descriptionEn;
              return (
                <article
                  key={item.id}
                  className="grid min-w-0 gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center"
                  data-type-id={item.id}
                >
                  <div className="min-w-0 space-y-2 text-sm">
                    <strong className="[overflow-wrap:anywhere]">
                      {typeName(item, locale)}
                    </strong>
                    {description && (
                      <p className="text-muted-foreground [overflow-wrap:anywhere]">
                        {description}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1">
                      {engine && !item.builtin && (
                        <StatusBadge
                          state="draft"
                          label={typeName(engine, locale)}
                        />
                      )}
                      <StatusBadge
                        state={item.riskCapable ? 'active' : 'unlinked'}
                        label={typeRiskLabel(item)}
                      />
                      <StatusBadge
                        state={item.status}
                        label={at(item.status)}
                      />
                    </div>
                    {query.data && (
                      <p className="text-muted-foreground text-xs">
                        {m['ops.types.usage']({
                          active: item.activeUsageCount,
                          total: item.usageCount,
                        })}
                      </p>
                    )}
                  </div>
                  <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2 sm:max-w-80 sm:justify-end">
                    {item.status === 'active' && canCreate(item) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-auto min-h-8 max-w-full whitespace-normal"
                        onClick={() => createActivity(item)}
                      >
                        {at('newFrom')}
                      </Button>
                    )}
                    {writable && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => loadType(item)}
                        >
                          {m['rewards.edit']()}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => command(item, 'set_status')}
                        >
                          {at(item.status === 'active' ? 'disable' : 'enable')}
                        </Button>
                        {item.usageCount === 0 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => command(item, 'delete')}
                          >
                            {at('delete')}
                          </Button>
                        ) : (
                          <p className="text-muted-foreground w-full text-xs sm:text-right">
                            {at('activity_type_in_use')}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
      <Dialog
        open={!!editor}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setEditor(undefined);
        }}
      >
        {editor && (
          <DialogContent
            aria-describedby={undefined}
            className={activityDrawer}
          >
            <DialogTitle>{at(editor.item ? 'edit' : 'new')}</DialogTitle>
            <TypeEditor
              current={editor.item}
              packProducts={packProducts}
              engines={capabilities}
              busy={save.isPending}
              error={save.error}
              save={(engine, type) =>
                save.mutate(
                  editor.item
                    ? {
                        action: 'update',
                        revision: editor.revision,
                        id: editor.item.id,
                        type,
                      }
                    : {
                        action: 'create',
                        revision: editor.revision,
                        type: { ...type, engine },
                      }
                )
              }
            />
          </DialogContent>
        )}
      </Dialog>
      {confirm.dialog}
    </div>
  );
}
