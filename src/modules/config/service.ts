import { capabilities } from '@/product/capabilities';
import { and, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import {
  affectedRows,
  db,
  hasDatabaseConfigured,
  isCloudflareWorker,
} from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { row } from '@/core/guest-ledger';
import { envConfigs } from '@/config';
import { imageTools } from '@/config/ai-tools';
import { config, riskRule } from '@/config/db/schema';
import { validateModerationSettings } from '@/config/moderation';
import {
  isPrivateConfigKey,
  normalizeConfigKey,
  PRIVATE_CONFIG_KEYS,
} from '@/config/private-settings';
import { signupKeys, signupValues } from '@/lib/activity-admin';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '@/lib/crypto';

import { getSettings } from './settings';

export type ConfigMap = Record<string, string>;

type PrivateConfigKey = (typeof PRIVATE_CONFIG_KEYS)[number];
const privateConfigKeys: ReadonlySet<string> = new Set(PRIVATE_CONFIG_KEYS);

export async function readPrivateConfig(name: PrivateConfigKey) {
  if (!privateConfigKeys.has(name)) throw new Error('Unknown private config');
  const [row]: { value: string | null }[] = await db()
    .select({ value: config.value })
    .from(config)
    .where(eq(config.name, name));
  return {
    stored: row?.value,
    plain:
      row?.value && isEncryptedSecret(row.value)
        ? await decryptSecret(row.value)
        : null,
  };
}

export class PrivateConfigConflict extends Error {}

/** Inspect only the sign-in client ID, never its secret or the full config map. */
export async function readGoogleSignInClientId(): Promise<string | undefined> {
  const [row]: { value: string | null }[] = await db()
    .select({ value: config.value })
    .from(config)
    .where(eq(config.name, 'google_client_id'));
  if (row?.value == null)
    return envConfigs.google_client_id?.trim() || undefined;
  const id = await readConfigValue(row.value);
  if (id === null) throw new Error('Sign-in client ID unreadable');
  return id.trim() || undefined;
}

async function savePrivateConfig(
  configs: ConfigMap,
  {
    name,
    expected,
  }: { name: PrivateConfigKey; expected: string | null | undefined }
) {
  const entries = Object.entries(configs);
  if (
    !privateConfigKeys.has(name) ||
    entries.length !== 1 ||
    entries[0][0] !== name
  )
    throw new Error('Invalid private config write');
  const value = entries[0][1];
  if (isEncryptedSecret(value)) throw new Error('Invalid private config value');
  if (!process.env.CONFIG_ENCRYPTION_KEY?.trim())
    throw new Error('Private config requires encryption');
  const sealed = await encryptSecret(value);
  if (!isEncryptedSecret(sealed))
    throw new Error('Private config requires encryption');

  // A single conditional write claims this exact revision across workers.
  if (expected === undefined) {
    try {
      await db().insert(config).values({ name, value: sealed });
    } catch (error) {
      if ((await readPrivateConfig(name)).stored !== undefined)
        throw new PrivateConfigConflict();
      throw error;
    }
  } else {
    const changed = affectedRows(
      await db()
        .update(config)
        .set({ value: sealed })
        .where(
          and(
            eq(config.name, name),
            expected === null
              ? isNull(config.value)
              : envConfigs.database_provider === 'mysql'
                ? sql`cast(${config.value} as binary) = cast(${expected} as binary)`
                : eq(config.value, expected)
          )
        )
    );
    if (changed !== 1) throw new PrivateConfigConflict();
  }
}

const MODERATION_RUNTIME_KEYS = [
  ...getSettings()
    .filter(({ group }) => group === 'moderation')
    .map(({ name }) => name),
  'waffo_merchant_id',
  'waffo_private_key',
];

async function readConfigValue(value: string | null): Promise<string | null> {
  return value !== null && isEncryptedSecret(value)
    ? decryptSecret(value)
    : value;
}

// In-memory cache
let cachedConfigs: ConfigMap | null = null;
let cacheTime = 0;
// Saving settings only clears the cache of the instance that handled the save.
// Cloudflare Workers run many short-lived isolates, so keep the TTL short there
// — otherwise other isolates serve stale payment / OAuth keys for up to an
// hour. Reading the config table once a minute is cheap.
const CACHE_TTL = isCloudflareWorker ? 60_000 : 3600_000;
let warnedNoDatabase = false;

/**
 * Get all configs from database.
 */
export async function getDbConfigs(): Promise<ConfigMap> {
  if (!capabilities.database) return {};
  const now = Date.now();
  if (cachedConfigs && now - cacheTime < CACHE_TTL) {
    return cachedConfigs;
  }

  try {
    // Hyperdrive deployments have no DATABASE_URL — hasDatabaseConfigured()
    // knows about the binding. Skipping here silently drops every admin
    // setting (payments, OAuth, storage…), so say so.
    if (!hasDatabaseConfigured()) {
      if (!warnedNoDatabase) {
        warnedNoDatabase = true;
        console.warn('[config] no database configured, skipping db configs');
      }
      return {};
    }

    const rows = await db()
      .select()
      .from(config)
      .where(
        notInArray(config.name, [
          ...PROTECTED_CONFIG_KEYS,
          ...PRIVATE_CONFIG_KEYS,
        ])
      );
    const result: ConfigMap = {};
    for (const row of rows) {
      if (!row.name || restrictedConfigKey(row.name) || row.value == null)
        continue;

      const plain = await readConfigValue(row.value);
      if (plain === null) {
        // Wrong/rotated encryption key — skip so env value (if any) applies.
        console.warn(`[config] failed to decrypt "${row.name}", skipping`);
        continue;
      }
      result[row.name] = plain;
    }

    cachedConfigs = result;
    cacheTime = now;
    return result;
  } catch (error) {
    console.error('[config] failed to load db configs', error);
    return {};
  }
}

/**
 * Get all configs merged: env + database (database overrides env).
 */
export async function getAllConfigs(): Promise<ConfigMap> {
  const dbConfigs = await getDbConfigs();
  const runtimeEnv = Object.fromEntries(
    Object.entries(envConfigs).filter(([name]) => !isPrivateConfigKey(name))
  );
  return { ...runtimeEnv, ...dbConfigs };
}

async function readModerationSettings(): Promise<ConfigMap> {
  if (!hasDatabaseConfigured()) {
    throw new Error('Moderation settings database is unavailable');
  }
  const rows: (typeof config.$inferSelect)[] = await db()
    .select()
    .from(config)
    .where(inArray(config.name, MODERATION_RUNTIME_KEYS));

  const environment: ConfigMap = envConfigs;
  const result: ConfigMap = {};
  for (const name of MODERATION_RUNTIME_KEYS) {
    if (environment[name] !== undefined) result[name] = environment[name];
  }
  for (const { name, value } of rows) {
    const plain = await readConfigValue(value);
    // A missing or undecryptable stored credential must fail validation when selected.
    result[name] = plain ?? '';
  }
  return result;
}

/** A failed read cannot be treated as a disabled moderation switch. */
export async function getModerationRuntimeConfigs(): Promise<ConfigMap> {
  const result = await readModerationSettings();
  const enabled = result.moderation_enabled;
  if (enabled !== undefined && enabled !== 'true' && enabled !== 'false') {
    throw new Error('Invalid moderation switch value');
  }
  return result;
}

/**
 * Keys that must never be written through the admin UI / DB config layer.
 *
 * These are infrastructure-critical or session-signing secrets that should
 * only ever come from environment variables. Allowing a compromised admin
 * (or a confused-deputy bug) to overwrite them would let an attacker rotate
 * the session-signing key out from under us, swap the database connection,
 * etc.
 */
const PROTECTED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  'auth_secret',
  'database_url',
  'database_auth_token',
  'database_provider',
  'db_schema',
  'db_singleton_enabled',
  'db_max_connections',
]);

/**
 * Keys whose values are secrets: encrypted at rest in the config table and
 * masked when returned to the admin UI.
 *
 * Derived from the settings definitions (password fields + private keys),
 * plus a name-pattern fallback so env-only secrets (e.g. stripe_secret_key)
 * and future custom keys are covered without registration.
 */
const SECRET_SETTING_NAMES: ReadonlySet<string> = new Set(
  getSettings()
    .filter((s) => s.type === 'password' || s.name.endsWith('_private_key'))
    .map((s) => s.name)
);

function restrictedConfigKey(name: string): boolean {
  return (
    PROTECTED_CONFIG_KEYS.has(normalizeConfigKey(name)) ||
    isPrivateConfigKey(name)
  );
}

const SECRET_KEY_PATTERN =
  /(_secret|_secret_key|_token|_password|_private_key|_api_key|_access_key|_api_v3_key)$/;

export function isSecretConfigKey(name: string): boolean {
  const normalized = normalizeConfigKey(name);
  return (
    isPrivateConfigKey(normalized) ||
    SECRET_SETTING_NAMES.has(normalized) ||
    SECRET_KEY_PATTERN.test(normalized)
  );
}

/** Mask marker — secrets never start with bullets, so it's unambiguous. */
const MASK_PREFIX = '••••••••';

/**
 * Mask a secret for display: keep the last 4 chars when long enough to be
 * unidentifiable from them, otherwise mask entirely.
 */
export function maskConfigValue(value: string): string {
  return value.length > 8 ? MASK_PREFIX + value.slice(-4) : MASK_PREFIX;
}

/** A masked value round-tripped from the admin UI means "unchanged". */
export function isMaskedConfigValue(value: string): boolean {
  return value.startsWith(MASK_PREFIX);
}

/** Endpoint settings → the saved secrets that get sent to that endpoint. */
const ENDPOINT_SECRETS: Record<string, string[]> = {
  openai_base_url: ['openai_api_key'],
  anthropic_base_url: ['anthropic_api_key'],
  r2_endpoint: ['r2_secret_key'],
  telegram_api_base: ['telegram_bot_token'],
  notify_webhook_url: ['notify_webhook_token'],
};

const normalizeEndpoint = (value: string | undefined) =>
  (value || '').trim().replace(/\/+$/, '');

/**
 * Throws when `changes` points an endpoint somewhere new but keeps the saved
 * secret for it (left out or masked). Secrets are write-only in the UI; without
 * this, anyone with settings.write could re-point an endpoint at their own
 * server and have the next request (or a settings test) deliver the key there.
 */
export function assertEndpointSecretsResupplied(
  changes: ConfigMap,
  saved: ConfigMap
) {
  for (const [endpoint, secrets] of Object.entries(ENDPOINT_SECRETS)) {
    const next = changes[endpoint];
    if (typeof next !== 'string' || isMaskedConfigValue(next)) continue;
    if (normalizeEndpoint(next) === normalizeEndpoint(saved[endpoint]))
      continue;
    for (const secret of secrets) {
      const provided = changes[secret];
      const reentered =
        typeof provided === 'string' &&
        provided !== '' &&
        !isMaskedConfigValue(provided);
      if (saved[secret] && !reentered)
        throw new Error(`Changing ${endpoint} requires re-entering ${secret}`);
    }
  }
}

const signupRevisionId = 'signup-bonus-revision';
const signupRevisionWhere = eq(riskRule.id, signupRevisionId);
export async function readSignupSettings() {
  const version = await row(riskRule, signupRevisionId);
  const values: Array<typeof config.$inferSelect> = await db()
    .select()
    .from(config)
    .where(inArray(config.name, signupKeys));
  const effective = Object.fromEntries(
    signupKeys.map((key) => [key, envConfigs[key] ?? ''])
  );
  for (const { name, value } of values) {
    if (value !== null) effective[name as keyof typeof effective] = value;
  }
  return {
    revision: Number(version?.revision ?? 0),
    settings: signupValues(effective),
  };
}

/**
 * Save multiple configs to database (upsert). Protected keys are silently
 * dropped — see PROTECTED_CONFIG_KEYS. Masked values round-tripped from the
 * admin UI are skipped (the user didn't change them). Secret keys are
 * encrypted at rest — see SECRET_SETTING_NAMES / SECRET_KEY_PATTERN.
 */
export async function saveConfigs(
  configs: ConfigMap,
  claim?:
    | { name: PrivateConfigKey; expected: string | null | undefined }
    | { signupRevision: number }
) {
  if (claim && 'name' in claim) return savePrivateConfig(configs, claim);

  const reserved = reservedConfigKeys();
  const changes = Object.entries(configs).filter(
    ([name, value]) => !restrictedConfigKey(name) && !isMaskedConfigValue(value)
  );
  for (const [name] of changes) {
    const normalized = normalizeConfigKey(name);
    if (normalized !== name && reserved.has(normalized))
      throw new Error(`Use the canonical setting key: ${normalized}`);
    if (!CUSTOM_KEY_PATTERN.test(name)) throw new Error('Invalid config key');
  }
  assertEndpointSecretsResupplied(
    Object.fromEntries(changes),
    await getAllConfigs()
  );
  for (const [name, value] of changes) imageTools.validate(name, value);
  if (changes.some(([name]) => MODERATION_RUNTIME_KEYS.includes(name))) {
    const moderation = await readModerationSettings();
    const updated = { ...moderation, ...Object.fromEntries(changes) };
    const moderationChanged = changes.some(([name, value]) => {
      if (value === moderation[name]) return false;
      if (name.startsWith('moderation_')) return true;
      return (
        updated.moderation_provider === 'waffo' &&
        updated.moderation_waffo_reuse_payment === 'true' &&
        (name === 'waffo_merchant_id' || name === 'waffo_private_key')
      );
    });
    if (moderationChanged) {
      for (const key of [
        'moderation_enabled',
        'moderation_waffo_reuse_payment',
      ]) {
        const value = updated[key];
        if (value !== undefined && value !== 'true' && value !== 'false') {
          throw new Error(`Invalid switch value for ${key}`);
        }
      }
      const invalid = validateModerationSettings(updated);
      if (invalid) throw new Error(invalid);
    }
  }
  const entries = await Promise.all(
    changes.map(
      async ([name, value]): Promise<[string, string]> =>
        isSecretConfigKey(name)
          ? [name, await encryptSecret(value)]
          : [name, value]
    )
  );
  if (entries.length === 0) {
    return;
  }

  let signupRevision: number | undefined;
  if (entries.some(([key]) => signupKeys.some((name) => name === key))) {
    const stored = await row(riskRule, signupRevisionId);
    signupRevision = claim?.signupRevision ?? stored?.revision ?? 0;
    if (!stored)
      await db()
        .insert(riskRule)
        .values({ id: signupRevisionId, revision: 0, data: '{}' })
        .onConflictDoUpdate({
          target: riskRule.id,
          set: { id: signupRevisionId },
        });
  }
  // A provider selection and its credentials, or a signup window, commit together.
  await atomic((q) => [
    signupRevision === undefined
      ? undefined
      : guard({
          table: riskRule,
          where: signupRevisionWhere,
          column: 'revision',
          require: eq(riskRule.revision, signupRevision),
          message: 'signup_bonus_conflict',
        }),
    ...entries.map(([name, value]) =>
      q
        .insert(config)
        .values({ name, value })
        .onConflictDoUpdate({ target: config.name, set: { value } })
    ),
    signupRevision === undefined
      ? undefined
      : q
          .update(riskRule)
          .set({ revision: signupRevision + 1 })
          .where(signupRevisionWhere),
  ]);

  // Invalidate cache
  cachedConfigs = null;
  cacheTime = 0;
}

/**
 * Get a single config value.
 */
export async function getConfig(name: string): Promise<string | undefined> {
  const configs = await getAllConfigs();
  return configs[name];
}

/**
 * Configs sanitized for the admin settings UI: protected keys removed,
 * secret values masked. Never send getAllConfigs() to a client — it
 * contains every env secret in plaintext.
 */
export async function getAdminConfigs(): Promise<ConfigMap> {
  const configs = await getAllConfigs();
  const result: ConfigMap = {};
  for (const [name, value] of Object.entries(configs)) {
    if (restrictedConfigKey(name)) continue;
    result[name] =
      isSecretConfigKey(name) && value ? maskConfigValue(value) : value;
  }
  return result;
}

// --- Custom configs -------------------------------------------------------

/** Valid custom config key: letters, digits, and `_ . : -`. */
const CUSTOM_KEY_PATTERN = /^[A-Za-z0-9_.:-]+$/;

/**
 * Keys that are "known" to the system — predefined settings plus every env
 * config key — and therefore not user-managed custom keys.
 */
function reservedModelKey(name: string) {
  return (
    imageTools.tools.length > 0 &&
    /^studio_.*_model$/.test(normalizeConfigKey(name))
  );
}

function reservedConfigKeys(): Set<string> {
  return new Set(
    [...getSettings().map((s) => s.name), ...Object.keys(envConfigs)].map(
      normalizeConfigKey
    )
  );
}

function isReservedConfigKey(name: string, reserved: Set<string>): boolean {
  return (
    restrictedConfigKey(name) ||
    reserved.has(normalizeConfigKey(name)) ||
    reservedModelKey(name)
  );
}

export interface CustomConfig {
  key: string;
  value: string;
}

/**
 * Custom (user-defined) configs: DB-stored key/value pairs that aren't part
 * of any predefined setting or env key. Secret-like values are masked before
 * returning to the admin UI.
 */
export async function getCustomConfigs(): Promise<CustomConfig[]> {
  const reserved = reservedConfigKeys();
  const dbConfigs = await getDbConfigs();
  return Object.entries(dbConfigs)
    .filter(([name]) => !isReservedConfigKey(name, reserved))
    .map(([key, value]) => ({
      key,
      value: isSecretConfigKey(key) && value ? maskConfigValue(value) : value,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Replace the entire set of custom configs: upsert the provided pairs and
 * delete any previously-stored custom key that's no longer present. Reserved
 * keys are rejected so the custom tab can't shadow a predefined setting.
 */
export async function replaceCustomConfigs(
  pairs: CustomConfig[]
): Promise<void> {
  const reserved = reservedConfigKeys();
  const seen = new Set<string>();
  const clean: Array<[string, string]> = [];

  for (const pair of pairs) {
    const key = (pair?.key ?? '').trim();
    if (!key) continue; // skip blank rows
    if (isReservedConfigKey(key, reserved))
      throw new Error(`Reserved key not allowed: ${key}`);
    if (!CUSTOM_KEY_PATTERN.test(key)) throw new Error(`Invalid key: ${key}`);
    const normalized = normalizeConfigKey(key);
    if (seen.has(normalized)) throw new Error(`Duplicate key: ${key}`);
    seen.add(normalized);
    clean.push([key, pair.value ?? '']);
  }

  const dbConfigs = await getDbConfigs();
  const existingCustom = Object.keys(dbConfigs).filter(
    (n) => !isReservedConfigKey(n, reserved)
  );
  const keep = new Set(clean.map(([k]) => k));
  const keepMasked = new Set(
    clean
      .filter(([, value]) => isMaskedConfigValue(value))
      .map(([name]) => normalizeConfigKey(name))
  );
  const toDelete = existingCustom.filter(
    (name) => !keep.has(name) && !keepMasked.has(normalizeConfigKey(name))
  );

  const entries = await Promise.all(
    clean
      .filter(([, value]) => !isMaskedConfigValue(value))
      .map(
        async ([name, value]): Promise<[string, string]> =>
          isSecretConfigKey(name)
            ? [name, await encryptSecret(value)]
            : [name, value]
      )
  );

  await atomic((q) => [
    ...toDelete.map((name) => q.delete(config).where(eq(config.name, name))),
    ...entries.map(([name, value]) =>
      q
        .insert(config)
        .values({ name, value })
        .onConflictDoUpdate({ target: config.name, set: { value } })
    ),
  ]);

  // Invalidate cache
  cachedConfigs = null;
  cacheTime = 0;
}

/**
 * Filter configs to only include public-safe keys.
 */
export function filterPublicConfigs(
  configs: ConfigMap,
  publicKeys: string[]
): ConfigMap {
  const result: ConfigMap = {};
  for (const key of publicKeys) {
    if (restrictedConfigKey(key) || isSecretConfigKey(key)) continue;
    if (key in configs) {
      result[key] = configs[key];
    }
  }
  return result;
}
