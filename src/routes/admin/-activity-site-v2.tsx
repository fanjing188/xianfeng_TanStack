import { useState } from 'react';
import { capabilities } from '@/product/capabilities';
import { Check, CircleAlert, SlidersHorizontal } from 'lucide-react';

import { hasCurrentTrial } from '@/lib/activity-admin';
import { operatingMode } from '@/lib/activity-operations-v2';
import { policySchema, type Policy } from '@/lib/guest-policy';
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
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

import { guestError } from './-activity-guest';
import { useActivityConfirmation } from './-activity-ui';
import {
  activityColumns,
  activityPanel,
  activitySelect,
  NumberField,
  v2,
} from './-activity-v2';
import { dollars, type GuestPolicy, type Report } from './-guest-shared';

const modes = [
  { mode: 'login', submit: false, purchase: false },
  { mode: 'try_first', submit: true, purchase: false },
  { mode: 'anonymous', submit: true, purchase: true },
] as const;

function samePolicy(a: Policy, b: Policy) {
  return (Object.keys(a) as (keyof Policy)[]).every((key) => a[key] === b[key]);
}

function guestOptionChanges(before: Policy, draft: Policy) {
  const changes: string[] = [];
  const compare = (
    label: string,
    from: string | number,
    to: string | number
  ) => {
    if (from !== to) changes.push(`${label} · ${from} → ${to}`);
  };
  compare(
    v2('loginToggle'),
    v2(before.login ? 'on' : 'off'),
    v2(draft.login ? 'on' : 'off')
  );
  compare(v2('sessionDays'), before.days, draft.days);
  compare(v2('concurrency'), before.concurrency, draft.concurrency);
  compare(v2('siteZone'), before.zone, draft.zone);
  compare(
    v2('siteChallenge'),
    v2('challenge_' + before.challenge),
    v2('challenge_' + draft.challenge)
  );
  if (before.siteKey !== draft.siteKey) changes.push(v2('publicKeyChanged'));
  return changes;
}

export function ActivitySite({
  data,
  pending,
  onDraftChange,
  save,
  busy,
  canWrite,
  back,
}: {
  data: Report;
  pending?: GuestPolicy;
  onDraftChange: (next?: GuestPolicy) => void;
  save: (value: GuestPolicy) => Promise<unknown>;
  busy: boolean;
  canWrite: boolean;
  back?: () => void;
}) {
  const { revision, ...before } = data.cfg;
  const { revision: baseRevision, ...draft } = pending ?? data.cfg;
  const outdated = baseRevision !== revision;
  const locked = !canWrite || busy || outdated;
  const selected = operatingMode(draft.submit, draft.purchase);
  const initial = operatingMode(before.submit, before.purchase);
  const set = (value: Partial<Policy>) => {
    if (locked) return;
    const next = { ...draft, ...value };
    onDraftChange(samePolicy(before, next) ? undefined : { ...next, revision });
  };
  const confirmation = useActivityConfirmation();
  const totals = data.budgets.find(({ id }) => id === 'site');
  const used = (totals?.spent ?? 0) + (totals?.held ?? 0);
  const modeChanged = initial !== selected;
  const keyChanged = before.siteKey !== draft.siteKey;
  const affected = data.campaigns.filter(
    (item) =>
      item.status === 'active' &&
      (modeChanged ||
        before.paused !== draft.paused ||
        before.budget !== draft.budget ||
        before.zone !== draft.zone ||
        before.concurrency !== draft.concurrency ||
        before.challenge !== draft.challenge ||
        keyChanged)
  );
  const ready = data.ready;
  const pausing =
    !before.paused &&
    draft.paused &&
    samePolicy({ ...before, paused: true }, draft);
  const verificationReady =
    !!draft.siteKey.trim() && (ready?.turnstileSecret ?? ready?.verification);
  const errors: string[] = [];
  if (!pausing) {
    if ((draft.submit || draft.purchase) && !ready?.network)
      errors.push(v2('network_unavailable'));
    if (draft.purchase && !ready?.email)
      errors.push(v2(capabilities.billing ? 'setupEmail' : 'setupBilling'));
    if (draft.challenge !== 'off' && !verificationReady)
      errors.push(
        !draft.siteKey.trim()
          ? m['ops.v5.missingSiteKey']()
          : m['ops.v5.missingSecret']()
      );
  }
  const budgetError = !policySchema.shape.budget.safeParse(draft.budget).success
    ? v2('invalidSiteBudget')
    : !pausing && draft.budget < used
      ? v2('budgetBelowUse')
      : undefined;
  const valid =
    !errors.length && !budgetError && policySchema.safeParse(draft).success;
  const modeSummary = modeChanged
    ? `${v2(initial)} → ${v2(selected)}`
    : v2(initial);
  const trialHint =
    draft.submit &&
    (draft.paused
      ? v2('trialPauseHint')
      : !hasCurrentTrial(data.campaigns) && v2('trialScheduleHint'));
  return (
    <div className="space-y-3" data-testid="activity-site-settings">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{v2('site')}</h2>
        {!canWrite && (
          <span className="text-muted-foreground text-sm">
            {v2('readOnly')}
          </span>
        )}
        {back && (
          <Button variant="outline" onClick={back}>
            {v2('returnToEdit')}
          </Button>
        )}
      </header>
      {outdated && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-52">{v2('staleSiteDraft')}</p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onDraftChange()}
          >
            {v2('reloadSite')}
          </Button>
        </div>
      )}
      <div className={activityColumns}>
        <section className={activityPanel}>
          <h3 className="text-lg font-semibold">{v2('visitorMode')}</h3>
          <fieldset
            disabled={locked}
            aria-label={v2('visitorMode')}
            className="min-w-0 space-y-2"
          >
            {modes.map(({ mode, submit, purchase }) => (
              <button
                type="button"
                aria-pressed={selected === mode}
                key={mode}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed',
                  selected === mode
                    ? 'border-primary bg-primary/5 ring-primary ring-1'
                    : 'enabled:hover:bg-muted'
                )}
                onClick={() => set({ submit, purchase })}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                    selected === mode &&
                      'bg-primary text-primary-foreground border-primary'
                  )}
                >
                  {selected === mode && (
                    <Check className="size-3" strokeWidth={3} />
                  )}
                </span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <strong className="text-sm">{v2(mode)}</strong>
                    {(initial === mode || selected === mode) && (
                      <span
                        className={cn(
                          'text-xs font-medium',
                          selected !== mode && 'text-muted-foreground'
                        )}
                      >
                        {v2(initial === mode ? 'modeSaved' : 'modePending')}
                      </span>
                    )}
                  </span>
                  <span className="text-muted-foreground block text-xs leading-5">
                    {v2(mode + 'Help')}
                  </span>
                </span>
              </button>
            ))}
            {selected === 'purchase_only' && (
              <div className="border-primary bg-primary/5 rounded-lg border p-3 text-sm">
                <strong>
                  {v2(selected)} ·{' '}
                  {v2(modeChanged ? 'modePending' : 'modeSaved')}
                </strong>
                <p>{v2(selected + 'Help')}</p>
              </div>
            )}
          </fieldset>
          <p className="text-muted-foreground text-xs leading-5">
            {v2('modeScope')}
          </p>
          {errors.length > 0 && (
            <div
              role="alert"
              className="text-destructive flex items-start gap-2 text-sm"
            >
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <ul className="min-w-0 space-y-1 wrap-anywhere">
                {errors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          )}
          {trialHint && <p className="text-sm">{trialHint}</p>}
          <GuestOptions
            value={pending ?? data.cfg}
            latestRevision={revision}
            canWrite={canWrite}
            busy={busy}
            apply={set}
          />
          {keyChanged && <p className="text-sm">{v2('sharedVerification')}</p>}
        </section>
        <aside className={activityPanel}>
          <h3 className="text-lg font-semibold">{v2('siteBudget')}</h3>
          <fieldset disabled={locked} className="min-w-0 space-y-3">
            <NumberField
              label={v2('totalUsd')}
              dollars
              value={draft.budget}
              change={(budget) => set({ budget })}
            />
            <p className="text-muted-foreground text-sm">
              {v2('spentHeld')} {dollars(used)}
            </p>
            {budgetError && (
              <p role="alert" className="text-destructive text-sm">
                {budgetError}
              </p>
            )}
            <label className="flex min-h-9 items-center justify-between gap-3 text-sm">
              {v2('emergency')}
              <Switch
                disabled={locked}
                checked={draft.paused}
                onCheckedChange={(paused) => set({ paused })}
              />
            </label>
          </fieldset>
          <div className="space-y-1 border-y py-3 text-sm">
            <h4 className="font-semibold">{v2('services')}</h4>
            {(['network', 'verification', 'email'] as const).map((key) => {
              const available =
                key === 'verification' ? verificationReady : ready?.[key];
              return (
                <p
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-x-2"
                >
                  <span>{v2(key)}</span>
                  <span className="text-muted-foreground">
                    {v2(
                      !ready ? 'unknown' : available ? 'ready' : 'unavailable'
                    )}
                  </span>
                </p>
              );
            })}
          </div>
          <p role="status" className="text-sm wrap-anywhere">
            {modeSummary}
            {canWrite && !outdated && (
              <span className="text-muted-foreground mt-1 block text-xs">
                {v2(
                  !pending
                    ? 'noSiteChanges'
                    : valid
                      ? 'reviewSiteHint'
                      : 'blockedSiteHint'
                )}
              </span>
            )}
          </p>
          {affected.length > 0 && (
            <div className="text-sm">
              <h4 className="font-semibold">{v2('affected')}</h4>
              <ul className="list-inside list-disc break-words">
                {affected.map((item) => (
                  <li key={item.id}>{item.name}</li>
                ))}
              </ul>
            </div>
          )}
          {before.paused !== draft.paused && (
            <p className="text-muted-foreground text-xs">
              {v2('restoreCondition')}
            </p>
          )}
          {canWrite && (
            <Button
              className="w-full"
              disabled={!valid || locked || !pending}
              onClick={() =>
                confirmation.confirm({
                  title: v2('confirmSite'),
                  confirmLabel: v2('applySite'),
                  summary: [
                    ...(modeChanged ? [modeSummary] : []),
                    ...(before.budget !== draft.budget
                      ? [
                          `${v2('siteBudget')} · ${dollars(before.budget)} → ${dollars(draft.budget)}`,
                        ]
                      : []),
                    ...(before.paused !== draft.paused
                      ? [
                          `${v2('emergency')} · ${v2(before.paused ? 'on' : 'off')} → ${v2(draft.paused ? 'on' : 'off')}`,
                        ]
                      : []),
                    ...guestOptionChanges(before, draft),
                    ...(keyChanged ? [v2('sharedVerification')] : []),
                    ...(trialHint ? [trialHint] : []),
                    ...affected.map((item) => item.name),
                  ],
                  run: async () => {
                    await save({ ...draft, revision: baseRevision });
                    onDraftChange();
                  },
                  message: guestError,
                })
              }
            >
              {v2('reviewSite')}
            </Button>
          )}
        </aside>
      </div>
      {confirmation.dialog}
    </div>
  );
}

// Validate the dialog separately so an unfinished budget never blocks editing these fields.
const guestOptionsSchema = policySchema
  .omit({ budget: true, paused: true })
  .strip();

function GuestOptions({
  value,
  latestRevision,
  canWrite,
  busy,
  apply,
}: {
  value: GuestPolicy;
  latestRevision: number;
  canWrite: boolean;
  busy: boolean;
  apply: (changes: Partial<Policy>) => void;
}) {
  // A poll can update the saved settings while this dialog is open, even
  // before anything has been applied to the parent draft.
  const [draft, setDraft] = useState<GuestPolicy>();
  const stale = (draft ?? value).revision !== latestRevision;
  const locked = !canWrite || stale || busy;
  const set = (changes: Partial<Policy>) =>
    setDraft((current) => current && { ...current, ...changes });
  const parsed = guestOptionsSchema.safeParse(draft);
  return (
    <Dialog
      open={!!draft}
      onOpenChange={(open) => setDraft(open ? value : undefined)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-muted-foreground text-xs wrap-anywhere">
          {value.zone} · {v2('siteChallenge')} ·{' '}
          {v2('challenge_' + value.challenge)}
        </span>
        <DialogTrigger
          render={<Button type="button" variant="outline" disabled={busy} />}
        >
          <SlidersHorizontal aria-hidden />
          {v2('guestOptions')}
        </DialogTrigger>
      </div>
      {draft && (
        <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-xl">
          <DialogHeader className="pr-7">
            <DialogTitle>{v2('guestOptions')}</DialogTitle>
            <DialogDescription>
              {canWrite ? v2('guestOptionsHint') : v2('readOnly')}
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain p-1">
            {stale && (
              <p role="alert" className="text-destructive mb-3 text-sm">
                {v2('staleGuestOptions')}
              </p>
            )}
            <fieldset disabled={locked} className="min-w-0 space-y-3">
              <div className="divide-y rounded-lg border px-3">
                {(['submit', 'purchase', 'login'] as const).map((key) => (
                  <label
                    key={key}
                    className="flex min-h-10 items-center justify-between gap-3 text-sm"
                  >
                    {v2(key + 'Toggle')}
                    <Switch
                      disabled={locked}
                      checked={draft[key]}
                      onCheckedChange={(checked) => set({ [key]: checked })}
                    />
                  </label>
                ))}
              </div>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <NumberField
                  value={draft.days}
                  change={(days) => set({ days })}
                  label={v2('sessionDays')}
                />
                <NumberField
                  value={draft.concurrency}
                  change={(concurrency) => set({ concurrency })}
                  label={v2('concurrency')}
                />
                <label className="space-y-1 text-sm font-medium">
                  {v2('siteZone')}
                  <Input
                    value={draft.zone}
                    onChange={(e) => set({ zone: e.target.value })}
                  />
                </label>
                <label className="space-y-1 text-sm font-medium">
                  {v2('siteChallenge')}
                  <select
                    className={activitySelect}
                    value={draft.challenge}
                    onChange={(e) =>
                      set({ challenge: e.target.value as Policy['challenge'] })
                    }
                  >
                    {(['off', 'first', 'always'] as const).map((key) => (
                      <option key={key} value={key}>
                        {v2('challenge_' + key)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-sm font-medium sm:col-span-2">
                  {v2('publicKey')}
                  <Input
                    value={draft.siteKey}
                    onChange={(e) => set({ siteKey: e.target.value })}
                  />
                </label>
              </div>
              <p className="text-muted-foreground text-xs leading-5">
                {v2('verificationScope')}
              </p>
            </fieldset>
            {!parsed.success && (
              <p role="alert" className="text-destructive mt-3 text-sm">
                {v2('guestOptionsInvalid')}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(undefined)}>
              {canWrite
                ? m['common.confirm.cancel']()
                : m['common.action.close']()}
            </Button>
            {canWrite && (
              <Button
                disabled={locked || !parsed.success}
                onClick={() => {
                  if (!parsed.success || locked) return;
                  apply(parsed.data);
                  setDraft(undefined);
                }}
              >
                {v2('applyDraft')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
