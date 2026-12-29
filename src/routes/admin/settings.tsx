import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { ExternalLink, FlaskConical, Minus, Plus, Save } from 'lucide-react';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';

import { tDynamic } from '@/core/i18n/dynamic';
import { Link } from '@/core/i18n/navigation';
import {
  APPEARANCE_ENABLED_KEY,
  COLOR_MODE_CONFIG_KEY,
  isAppearanceValue,
  type AppearanceKey,
} from '@/config/appearance';
import { MODERATION_SETTINGS_ERRORS } from '@/config/moderation';
import {
  getSettingGroups,
  getSettings,
  getSettingTabs,
  moderationProviderLabels,
  type Setting,
} from '@/modules/config/settings';
import {
  getTestSpec,
  type TestResult,
} from '@/modules/config/settings-test-specs';
import { adminErrorMessage } from '@/lib/admin-error-message';
import { validModel } from '@/lib/ai-tools';
import { apiGet, apiPost } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import {
  appearanceOptions,
  colorModeOptions,
  useAppearance,
} from '@/hooks/use-appearance';
import { ImageToolSettings } from '@/components/admin/image-tool-settings';
import { SectionTabs } from '@/components/admin/section-tabs';
import { SettingsTestDialog } from '@/components/admin/settings-test-dialog';
import { AppearanceOptions } from '@/components/appearance-options';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent } from '@/components/ui/tabs';

import { launchTarget } from './-launch-settings';

function AdminSettingsPage() {
  const launch = launchTarget(Route.useSearch().launch);
  const placeholders: Record<string, string> = {
    app_name: m['admin.settings.placeholders.app_name'](),
    app_description: m['admin.settings.placeholders.app_description'](),
    initial_credits_description:
      m['admin.settings.placeholders.initial_credits_description'](),
    wechat_api_v3_key: m['admin.settings.placeholders.wechat_api_v3_key'](),
    cloudflare_email_api_token:
      m['admin.settings.placeholders.cloudflare_email_api_token'](),
    cloudflare_email_account_id:
      m['admin.settings.placeholders.cloudflare_email_account_id'](),
    creem_test_amount: m['admin.settings.placeholders.creem_test_amount'](),
    paypal_test_amount: m['admin.settings.placeholders.paypal_test_amount'](),
    alipay_test_amount: m['admin.settings.placeholders.alipay_test_amount'](),
    wechat_test_amount: m['admin.settings.placeholders.wechat_test_amount'](),
    moderation_provider: m['admin.settings.moderation.select_provider'](),
    moderation_secondary_provider:
      m['admin.settings.moderation.select_provider'](),
  };
  const queryClient = useQueryClient();
  const router = useRouter();
  const { activity, canEditSettings } = Route.useRouteContext();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState(launch?.tab ?? 'general');
  const [selection, setSelection] = useState<Record<string, string>>(
    launch ? { [launch.tab]: launch.group } : {}
  );
  useEffect(() => {
    if (!launch) return;
    setActiveTab(launch.tab);
    setSelection((prev) => ({ ...prev, [launch.tab]: launch.group }));
  }, [launch?.step]);
  const [testingGroup, setTestingGroup] = useState<string | null>(null);
  const [customDraft, setCustomRows] =
    useState<{ key: string; value: string }[]>();

  const tabs = getSettingTabs();
  const groups = getSettingGroups();
  const settings = getSettings();

  const generalQuery = useQuery({
    queryKey: ['admin-config'],
    queryFn: () => apiGet<Record<string, string>>('/api/admin/config'),
  });

  const customQuery = useQuery({
    queryKey: ['admin-config-custom'],
    enabled: activeTab === 'custom',
    queryFn: () =>
      apiGet<{ key: string; value: string }[]>('/api/admin/config/custom'),
  });

  const activeQuery = activeTab === 'custom' ? customQuery : generalQuery;
  const loadedConfigs = generalQuery.data;
  const configs = { ...loadedConfigs, ...draft };
  const customRows = customDraft ?? customQuery.data ?? [];

  function handleChange(name: string, value: string) {
    if (!canEditSettings) return;
    setDraft((prev) => ({ ...prev, [name]: value }));
    if (INSTANT_SETTINGS.has(name)) instantSaveMutation.mutate({ name, value });
  }

  // Keep changes made on other tabs when the server returns masked settings.
  function clearSubmitted(values: Record<string, string>) {
    setDraft((prev) => {
      const next = { ...prev };
      for (const [key, value] of Object.entries(values)) {
        if (next[key] === value) delete next[key];
      }
      return next;
    });
  }

  const { applySiteAppearance } = useAppearance();
  const { setTheme } = useTheme();
  const instantSaveMutation = useMutation({
    mutationFn: ({ name, value }: { name: string; value: string }) =>
      apiPost('/api/admin/config', { [name]: value }),
    onSuccess: (_, { name, value }) => {
      queryClient.setQueryData<Record<string, string>>(
        ['admin-config'],
        (old) => ({ ...old, [name]: value })
      );
      clearSubmitted({ [name]: value });
      if (name === APPEARANCE_ENABLED_KEY) {
        // Switches the style source (code vs settings); the root loader
        // re-renders <html> from it, keeping other unsaved form edits.
        router.invalidate();
        toast.success(m['admin.settings.applied']());
        return;
      }
      const key = ADMIN_APPEARANCE_FIELDS[name];
      if (key && isAppearanceValue(key, value)) {
        applySiteAppearance(key, value);
      } else if (name === COLOR_MODE_CONFIG_KEY) {
        // Preview it on the admin's own screen too.
        setTheme(value);
        router.invalidate();
      } else {
        router.invalidate();
      }
      queryClient.invalidateQueries({ queryKey: ['public-config'] });
      toast.success(m['admin.settings.applied']());
    },
    onError: (err, { name, value }) => {
      clearSubmitted({ [name]: value });
      toast.error(adminErrorMessage(err, m['admin.settings.save_error']()));
    },
  });

  function addCustomRow() {
    setCustomRows([...customRows, { key: '', value: '' }]);
  }

  function removeCustomRow(index: number) {
    setCustomRows(customRows.filter((_, i) => i !== index));
  }

  function updateCustomRow(
    index: number,
    field: 'key' | 'value',
    value: string
  ) {
    setCustomRows(
      customRows.map((row, i) =>
        i === index ? { ...row, [field]: value } : row
      )
    );
  }

  const saveMutation = useMutation({
    mutationFn: (toSave: Record<string, string>) =>
      apiPost('/api/admin/config', toSave),
    onSuccess: async (_, values) => {
      clearSubmitted(values);
      toast.success(m['admin.settings.save_success']());
      await queryClient.invalidateQueries({ queryKey: ['admin-config'] });
      queryClient.invalidateQueries({ queryKey: ['public-config'] });
      // Root loader carries the site theme; re-run it to repaint.
      router.invalidate();
    },
    onError: (err: any) => {
      const message = err instanceof Error ? err.message : '';
      const localized = moderationSettingsMessage(message);
      toast.error(
        localized !== message
          ? localized
          : adminErrorMessage(err, m['admin.settings.save_error']())
      );
    },
  });

  const customSaveMutation = useMutation({
    mutationFn: (rows: { key: string; value: string }[]) =>
      apiPost('/api/admin/config/custom', { configs: rows }),
    onSuccess: async () => {
      setCustomRows(undefined);
      toast.success(m['admin.settings.save_success']());
      await queryClient.invalidateQueries({
        queryKey: ['admin-config-custom'],
      });
      queryClient.invalidateQueries({ queryKey: ['public-config'] });
    },
    onError: (err: any) => {
      toast.error(adminErrorMessage(err, m['admin.settings.save_error']()));
    },
  });

  const saving =
    saveMutation.isPending ||
    customSaveMutation.isPending ||
    instantSaveMutation.isPending;
  const pending = settings.filter(
    ({ name, group, defaultValue }) =>
      group !== 'credit' &&
      !INSTANT_SETTINGS.has(name) &&
      draft[name] !== undefined &&
      draft[name] !== (loadedConfigs?.[name] ?? defaultValue ?? '')
  );
  const changes = pending.filter((s) => s.tab === activeTab);
  const canSave =
    canEditSettings &&
    (activeTab === 'custom' || changes.length > 0) &&
    activeQuery.isSuccess &&
    !activeQuery.isFetching &&
    !saving;

  function handleSave() {
    if (!canSave) return;
    if (activeTab === 'custom') {
      const rows = customRows
        .map((r) => ({ key: r.key.trim(), value: r.value }))
        .filter((r) => r.key);
      customSaveMutation.mutate(rows);
      return;
    }
    const toSave: Record<string, string> = {};
    for (const { name, group } of changes) {
      if (group === 'image_tools' && !validModel(draft[name])) {
        selectGroup(group);
        toast.error(m['admin.aiTools.invalid']());
        return;
      }
      toSave[name] = draft[name];
    }
    saveMutation.mutate(toSave);
  }

  const tabSettings = settings.filter(
    (s) => s.tab === activeTab && s.group !== 'credit'
  );
  const pendingTabs = new Set(pending.map((s) => s.tab));
  if (customDraft) pendingTabs.add('custom');
  const pendingGroups = new Set(changes.map((s) => s.group));
  const tabGroups = groups.filter(
    (group) =>
      group.tab === activeTab && tabSettings.some((s) => s.group === group.name)
  );
  const selected =
    tabGroups.find((group) => group.name === selection[activeTab]) ??
    tabGroups[0];
  const selectGroup = (group: string) =>
    setSelection((current) => ({ ...current, [activeTab]: group }));
  const disabled = !canEditSettings || saving;
  const groupLabel = (name: string) =>
    tDynamic(`admin.settings.groups.${name}.title`);
  const pendingMark = (
    <span
      aria-hidden="true"
      title={m['admin.settings.unsaved']()}
      className="bg-primary inline-block size-1.5 shrink-0 rounded-full"
    />
  );

  function renderGroup(name: string) {
    const testSpec = getTestSpec(name);
    const fields = tabSettings.filter(
      (s) =>
        s.group === name &&
        (name !== 'appearance' ||
          s.name === APPEARANCE_ENABLED_KEY ||
          configs[APPEARANCE_ENABLED_KEY] === 'true') &&
        (name !== 'moderation' || showModerationField(s.name, configs))
    );
    return (
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b">
          <CardTitle>{groupLabel(name)}</CardTitle>
          {canEditSettings && testSpec && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => setTestingGroup(name)}
            >
              <FlaskConical aria-hidden />
              {name === 'moderation'
                ? m['admin.settings.moderation.test_connection']()
                : m['admin.settings.test.button']()}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {name === 'image_tools' ? (
            <ImageToolSettings
              configs={configs}
              saved={loadedConfigs ?? {}}
              disabled={disabled}
              onChange={handleChange}
            />
          ) : (
            <fieldset disabled={disabled} className="min-w-0 space-y-5">
              {fields.map((setting) => (
                <SettingField
                  key={setting.name}
                  setting={setting}
                  label={tDynamic(`admin.settings.fields.${setting.name}`)}
                  placeholder={
                    placeholders[setting.name] ?? setting.placeholder
                  }
                  tip={
                    moderationFieldTip(setting.name, configs) ??
                    fieldTip(setting.name)
                  }
                  extra={fieldExtra(setting.name, configs)}
                  value={configs[setting.name] ?? setting.defaultValue ?? ''}
                  onChange={(v) => handleChange(setting.name, v)}
                />
              ))}
            </fieldset>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 p-3 sm:p-6">
      {launch && (
        <Link
          className="text-sm underline"
          href={'/admin/ops#step-' + launch.step}
        >
          {m['admin.ops.back']()}
        </Link>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{m['admin.settings.title']()}</h1>
          <p className="text-muted-foreground mt-1 text-sm" role="status">
            {pendingGroups.size
              ? m['admin.settings.pending_groups']({
                  groups: [...pendingGroups].map(groupLabel).join('、'),
                })
              : m['admin.settings.description']()}
          </p>
        </div>
        {canEditSettings ? (
          <Button onClick={handleSave} disabled={!canSave} className="gap-2">
            <Save className="size-4" />
            {saving ? m['admin.settings.saving']() : m['admin.settings.save']()}
          </Button>
        ) : (
          <span className="text-muted-foreground shrink-0 text-sm">
            {m['admin.settings.read_only']()}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
        <nav
          aria-label={m['admin.settings.title']()}
          className="grid shrink-0 grid-cols-4 gap-1 sm:grid-cols-6 lg:sticky lg:top-6 lg:w-48 lg:grid-cols-1"
        >
          {tabs.map((tab) => (
            <button
              key={tab.name}
              onClick={() => setActiveTab(tab.name)}
              aria-current={activeTab === tab.name ? 'page' : undefined}
              className={cn(
                'focus-visible:ring-ring relative min-h-10 rounded-md px-1 py-2 text-sm font-medium transition-colors focus-visible:ring-2 lg:px-3 lg:text-left',
                activeTab === tab.name
                  ? 'text-foreground bg-muted'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
              )}
            >
              {tDynamic(`admin.settings.tabs.${tab.name}`)}
              {pendingTabs.has(tab.name) && (
                <span className="absolute top-0.5 right-1 flex h-3 items-center lg:top-1/2 lg:right-3 lg:-translate-y-1/2">
                  {pendingMark}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1 space-y-4">
          {activeQuery.isError ? (
            <div role="alert" className="space-y-3 text-sm">
              <p>{m['admin.settings.load_error']()}</p>
              <Button
                variant="outline"
                disabled={activeQuery.isFetching}
                onClick={() => void activeQuery.refetch()}
              >
                {m['admin.settings.retry']()}
              </Button>
            </div>
          ) : activeQuery.isPending ? (
            <div className="text-muted-foreground">{m['admin.loading']()}</div>
          ) : activeTab === 'custom' ? (
            <fieldset disabled={disabled} className="min-w-0">
              <Card>
                <CardHeader>
                  <CardTitle>{m['admin.settings.custom.title']()}</CardTitle>
                  <p className="text-muted-foreground text-sm">
                    {m['admin.settings.custom.description']()}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  {customRows.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                      {m['admin.settings.custom.empty']()}
                    </p>
                  )}
                  {customRows.map((row, i) => (
                    <div
                      key={i}
                      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]"
                    >
                      <Input
                        aria-label={m[
                          'admin.settings.custom.key_placeholder'
                        ]()}
                        value={row.key}
                        onChange={(e) =>
                          updateCustomRow(i, 'key', e.target.value)
                        }
                        placeholder={m[
                          'admin.settings.custom.key_placeholder'
                        ]()}
                        className="min-w-0 font-mono"
                      />
                      <textarea
                        aria-label={m[
                          'admin.settings.custom.value_placeholder'
                        ]()}
                        value={row.value}
                        onChange={(e) =>
                          updateCustomRow(i, 'value', e.target.value)
                        }
                        placeholder={m[
                          'admin.settings.custom.value_placeholder'
                        ]()}
                        rows={1}
                        className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 max-h-48 min-h-8 w-full min-w-0 resize-y rounded-lg border bg-transparent px-2.5 py-1 text-base leading-6 transition-colors outline-none focus-visible:ring-3 max-sm:col-span-full max-sm:row-start-2 md:text-sm"
                      />
                      <Button
                        variant="outline"
                        size="icon"
                        className="max-sm:col-start-2 max-sm:row-start-1"
                        onClick={() => removeCustomRow(i)}
                        aria-label={m['admin.settings.custom.remove']()}
                      >
                        <Minus className="size-4" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    onClick={addCustomRow}
                    className="gap-1.5"
                  >
                    <Plus className="size-4" />
                    {m['admin.settings.custom.add']()}
                  </Button>
                </CardContent>
              </Card>
            </fieldset>
          ) : (
            selected && (
              <>
                {tabGroups.length === 1 ? (
                  renderGroup(selected.name)
                ) : (
                  <Tabs
                    key={activeTab}
                    value={selected.name}
                    onValueChange={(value) => selectGroup(String(value))}
                    className="min-w-0 flex-col gap-4"
                  >
                    <SectionTabs
                      label={tDynamic(`admin.settings.tabs.${activeTab}`)}
                      items={tabGroups.map(({ name }) => ({
                        value: name,
                        label: (
                          <>
                            {groupLabel(name)}
                            {pendingGroups.has(name) && pendingMark}
                          </>
                        ),
                      }))}
                    />
                    <TabsContent
                      key={selected.name}
                      className="min-w-0"
                      value={selected.name}
                    >
                      {renderGroup(selected.name)}
                    </TabsContent>
                  </Tabs>
                )}
                {activeTab === 'user' && activity.includes('settings.read') && (
                  <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm">
                    <span>{m['ops.moved']()}</span>
                    <Link
                      className="text-primary font-medium underline"
                      href="/admin/activities?kind=signup"
                    >
                      {m['ops.manage']()} →
                    </Link>
                  </div>
                )}
              </>
            )
          )}
        </div>
      </div>

      {canEditSettings && testingGroup && getTestSpec(testingGroup) && (
        <SettingsTestDialog
          open={!!testingGroup}
          onOpenChange={(open) => !open && setTestingGroup(null)}
          group={testingGroup}
          spec={getTestSpec(testingGroup)!}
          groupTitle={tDynamic(`admin.settings.groups.${testingGroup}.title`)}
          description={
            testingGroup === 'moderation'
              ? m['admin.settings.moderation.test_description']()
              : testingGroup === 'apimart' || testingGroup === 'kie'
                ? m['admin.settings.test.image_provider_description']()
                : undefined
          }
          formatResult={
            testingGroup === 'moderation'
              ? formatModerationTestResult
              : undefined
          }
          configOverrides={Object.fromEntries(
            settings
              .filter(
                (s) => s.group === testingGroup && configs[s.name] !== undefined
              )
              .map((s) => [s.name, configs[s.name]])
          )}
        />
      )}
    </div>
  );
}

// Saved secrets come back masked with this prefix (see modules/config/service).
const MASKED_PREFIX = '••••••••';

/**
 * Telegram's getUpdates link for the token in the form, so the admin can read
 * chat.id after messaging the bot. Built only from an unsaved, well-formed
 * token — a saved token is masked and never sent back to the browser.
 */
function TelegramChatIdHelper({
  configs,
}: {
  configs: Record<string, string>;
}) {
  const token = (configs.telegram_bot_token || '').trim();
  if (!token) return null;
  if (token.startsWith(MASKED_PREFIX)) {
    return (
      <p className="text-muted-foreground text-xs">
        {m['admin.settings.telegram_token_masked']()}
      </p>
    );
  }
  if (!/^\d+:[\w-]+$/.test(token)) return null;
  const base =
    (configs.telegram_api_base || '').trim() || 'https://api.telegram.org';
  const url = `${base.replace(/\/+$/, '')}/bot${token}/getUpdates`;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="text-primary inline-flex items-center gap-1 text-xs font-medium underline-offset-4 hover:underline"
    >
      {m['admin.settings.telegram_get_chat_id']()}
      <ExternalLink className="size-3" />
    </a>
  );
}

function fieldExtra(name: string, configs: Record<string, string>): ReactNode {
  if (name === 'telegram_chat_id') {
    return <TelegramChatIdHelper configs={configs} />;
  }
  return null;
}

function showModerationField(
  name: string,
  configs: Record<string, string>
): boolean {
  const provider = configs.moderation_provider;
  if (name === 'moderation_enabled' || name === 'moderation_provider') {
    return true;
  }
  if (name === 'moderation_secondary_provider') return provider === 'waffo';
  if (name === 'moderation_waffo_reuse_payment') {
    return (
      provider === 'waffo' &&
      !!(
        configs.moderation_waffo_reuse_payment === 'true' ||
        (configs.waffo_merchant_id && configs.waffo_private_key)
      )
    );
  }
  if (
    name === 'moderation_waffo_merchant_id' ||
    name === 'moderation_waffo_private_key'
  ) {
    return (
      provider === 'waffo' && configs.moderation_waffo_reuse_payment !== 'true'
    );
  }
  const fullProvider =
    provider === 'waffo' ? configs.moderation_secondary_provider : provider;
  return name === `moderation_${fullProvider}_api_key`;
}

function moderationFieldTip(
  name: string,
  configs: Record<string, string>
): string | undefined {
  const provider =
    name === 'moderation_provider'
      ? configs.moderation_provider
      : name === 'moderation_secondary_provider'
        ? configs.moderation_secondary_provider
        : undefined;
  switch (provider) {
    case 'waffo':
      return m['admin.settings.moderation.waffo_capability']();
    case 'seeapi':
      return m['admin.settings.moderation.seeapi_capability']();
    case 'openai':
    case 'apimart':
      return m['admin.settings.moderation.full_capability']();
  }
}

function moderationSettingsMessage(message: string): string {
  switch (message) {
    case MODERATION_SETTINGS_ERRORS.provider:
      return m['admin.settings.moderation.error_provider']();
    case MODERATION_SETTINGS_ERRORS.secondary:
      return m['admin.settings.moderation.error_secondary']();
    case MODERATION_SETTINGS_ERRORS.credentials:
      return m['admin.settings.moderation.error_credentials']();
    case 'Moderation connection tests passed.':
      return m['admin.settings.moderation.test_passed']();
    case 'One or more moderation connection tests failed.':
      return m['admin.settings.moderation.test_failed']();
    default:
      return message;
  }
}

function formatModerationTestResult(result: TestResult): TestResult {
  const details = result.details
    ? Object.fromEntries(
        Object.entries(result.details).map(([check, value]) => {
          const [provider, modality] = check.split('_');
          const providerName =
            moderationProviderLabels[
              provider as keyof typeof moderationProviderLabels
            ];
          const checkName =
            modality === 'text'
              ? m['admin.settings.moderation.test_text']()
              : m['admin.settings.moderation.test_image']();
          return [
            providerName ? `${providerName} · ${checkName}` : check,
            value === 'Passed'
              ? m['admin.settings.moderation.check_passed']()
              : m['admin.settings.moderation.check_failed'](),
          ];
        })
      )
    : undefined;
  return {
    ...result,
    message: moderationSettingsMessage(result.message),
    details,
  };
}

// Optional per-field help text: `admin.settings.tips.<name>` if defined.
function fieldTip(name: string): string | undefined {
  const key = `admin.settings.tips.${name}`;
  const text = tDynamic(key);
  return text === key ? undefined : text;
}

// Appearance settings render as chip pickers instead of a plain select.
const ADMIN_APPEARANCE_FIELDS: Record<string, AppearanceKey> = {
  app_theme: 'theme',
  app_font: 'font',
  app_font_size: 'fontSize',
  app_sidebar_variant: 'sidebarVariant',
  app_sidebar_collapsible: 'sidebarCollapsible',
};

// Saved as soon as they change, without the Save button.
const INSTANT_SETTINGS = new Set([
  APPEARANCE_ENABLED_KEY,
  ...Object.keys(ADMIN_APPEARANCE_FIELDS),
  COLOR_MODE_CONFIG_KEY,
  'user_theme_enabled',
]);

function settingOptionLabel(option: { value: string; label: string }) {
  const key = `admin.settings.option.${option.value}`;
  const translated = tDynamic(key);
  return translated === key ? option.label : translated;
}

function SettingField({
  setting,
  label,
  placeholder,
  tip,
  extra,
  value,
  onChange,
}: {
  setting: Setting;
  label: string;
  placeholder?: string;
  tip?: string;
  /** Rendered between the input and the tip (field-specific helpers). */
  extra?: ReactNode;
  value: string;
  onChange: (value: string) => void;
}) {
  const tipNode = tip ? (
    <p className="text-muted-foreground text-xs leading-relaxed break-words whitespace-pre-line">
      {tip}
    </p>
  ) : null;

  const appearanceKey = ADMIN_APPEARANCE_FIELDS[setting.name];
  if (appearanceKey || setting.name === COLOR_MODE_CONFIG_KEY) {
    return (
      <div className="space-y-2">
        <Label>{label}</Label>
        <AppearanceOptions
          options={
            appearanceKey
              ? appearanceOptions(appearanceKey)
              : colorModeOptions()
          }
          value={value}
          onChange={onChange}
        />
        {tipNode}
      </div>
    );
  }

  if (setting.type === 'switch') {
    return (
      <div className="flex min-w-0 items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={setting.name}>{label}</Label>
          {tipNode}
        </div>
        <Switch
          id={setting.name}
          checked={value === 'true'}
          onCheckedChange={(checked) => onChange(checked ? 'true' : 'false')}
        />
      </div>
    );
  }

  if (setting.type === 'select' && setting.options) {
    return (
      <div className="space-y-2">
        <Label htmlFor={setting.name}>{label}</Label>
        <Select
          items={setting.options.map((option) => ({
            value: option.value,
            label: settingOptionLabel(option),
          }))}
          value={value}
          onValueChange={(v) => onChange(v || '')}
        >
          <SelectTrigger id={setting.name} className="w-full min-w-0">
            <SelectValue
              placeholder={placeholder || m['admin.select_placeholder']()}
            />
          </SelectTrigger>
          <SelectContent>
            {setting.options.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {settingOptionLabel(opt)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {tipNode}
      </div>
    );
  }

  if (setting.type === 'textarea') {
    return (
      <div className="space-y-2">
        <Label htmlFor={setting.name}>{label}</Label>
        <textarea
          id={setting.name}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={3}
          className={cn(
            'border-input placeholder:text-muted-foreground focus-visible:ring-ring flex w-full rounded-md border bg-transparent px-3 py-2 text-sm focus-visible:ring-1 focus-visible:outline-none',
            setting.name === 'moderation_waffo_private_key' &&
              '[-webkit-text-security:disc]'
          )}
          spellCheck={
            setting.name === 'moderation_waffo_private_key' ? false : undefined
          }
        />
        {tipNode}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={setting.name}>{label}</Label>
      <Input
        id={setting.name}
        type={
          setting.type === 'password'
            ? 'password'
            : setting.type === 'number'
              ? 'number'
              : 'text'
        }
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(event) => {
          if (setting.name !== 'waffo_private_key') return;
          const key = event.clipboardData.getData('text').trim();
          if (!/[\r\n]/.test(key)) return;
          event.preventDefault();
          onChange(key.replace(/\r\n?|\n/g, '\\n'));
        }}
        placeholder={placeholder}
      />
      {extra}
      {tipNode}
    </div>
  );
}

export const Route = createFileRoute('/admin/settings')({
  validateSearch: (search: Record<string, unknown>) => ({
    launch: launchTarget(search.launch)?.step,
  }),
  component: AdminSettingsPage,
});
