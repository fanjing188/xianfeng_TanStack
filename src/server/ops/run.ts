import { capabilities } from '@/product/capabilities';

import { authChannels } from '@/core/auth/providers';
import { AtomicGuardError } from '@/core/db/atomic';
import { envConfigs } from '@/config';
import { getAllConfigs } from '@/modules/config/service';
import { readState, saveState } from '@/modules/site-ops/service';
import { storageProvider } from '@/modules/storage/service';
import type {
  Health,
  Overview,
  Provider,
  ProviderReceipt,
} from '@/lib/site-ops';
import type { PageRecord } from '@/lib/sitemap';

import { bingMap, googleMap, pushIndexNow } from './search';

type State = Overview & { versions: Record<string, string>; enrolled: boolean };
export async function overview() {
  const row = await readState('run');
  const state: State = row
    ? JSON.parse(row.data)
    : {
        automatic: false,
        paused: false,
        enrolled: false,
        versions: {},
        receipts: {},
        history: [],
      };
  const { versions: _, ...data } = state;
  return {
    state,
    data,
    revision: row?.revision ?? 0,
    busy: (row?.leaseUntil ?? 0) > Date.now(),
  };
}
export async function health(): Promise<Health> {
  const c = await getAllConfigs();
  const auth = authChannels(c);
  const configured = (...keys: string[]) => keys.every((k) => !!c[k]?.trim());
  const payment = Object.entries({
    stripe: ['secret_key', 'signing_secret'],
    paypal: ['client_id', 'client_secret', 'webhook_id'],
    creem: ['api_key', 'signing_secret'],
    alipay: ['app_id', 'private_key', 'public_key'],
    wechat: ['app_id', 'mch_id', 'private_key', 'api_v3_key'],
    waffo: ['private_key', 'merchant_id', 'store_id', 'webhook_public_key'],
  }).some(
    ([name, keys]) =>
      c[name + '_enabled'] === 'true' &&
      configured(...keys.map((k) => name + '_' + k))
  );
  const url = new URL(envConfigs.app_url);
  return {
    payment: capabilities.billing ? payment : null,
    login: capabilities.auth
      ? auth.emailEnabled || !!Object.keys(auth.socialProviders).length
      : null,
    mail: authChannels({ ...c, email_auth_enabled: 'true' })
      .passwordResetEnabled,
    storage: capabilities.storage
      ? (() => {
          try {
            return !!storageProvider(c);
          } catch {
            return false;
          }
        })()
      : null,
    domain:
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !/^(localhost|127\.|\[|0\.)/.test(url.hostname),
  };
}
export function delta(entries: PageRecord[], versions: Record<string, string>) {
  return entries.filter((p) => versions[p.url] !== p.version).slice(0, 10000);
}
async function deliver(state: State, entries: PageRecord[], force: boolean) {
  const e = process.env;
  const origin = new URL(envConfigs.app_url).origin;
  const changes = delta(entries, state.versions);
  const providers: Provider[] = ['indexNow', 'google', 'bing'];
  await Promise.all(
    providers.map(async (name) => {
      const previous = state.receipts[name];
      if (
        !force &&
        (previous?.state === 'blocked' || (previous?.next ?? 0) > Date.now())
      )
        return;
      let receipt: ProviderReceipt = { state: 'off' };
      const key = e.INDEXNOW_KEY;
      try {
        if (!state.health?.domain)
          receipt = { state: 'blocked', code: 'domain' };
        else if (name === 'indexNow' && key) {
          if (!changes.length) return;
          receipt = await pushIndexNow(
            fetch,
            origin,
            key,
            changes.map((p) => p.url)
          );
          if (['received', 'pending'].includes(receipt.state)) {
            const versions = { ...state.versions };
            for (const p of changes) versions[p.url] = p.version;
            state.versions = Object.fromEntries(
              entries
                .filter((p) => versions[p.url])
                .map((p) => [p.url, versions[p.url]])
            );
          }
        } else if (name === 'bing' && e.BING_WEBMASTER_API_KEY)
          receipt = await bingMap(
            fetch,
            origin,
            e.BING_WEBMASTER_API_KEY,
            force,
            previous
          );
        else if (
          name === 'google' &&
          e.GSC_CLIENT_ID &&
          e.GSC_CLIENT_SECRET &&
          e.GSC_REFRESH_TOKEN
        )
          receipt = await googleMap(
            fetch,
            origin,
            {
              property: e.GSC_PROPERTY || origin + '/',
              clientId: e.GSC_CLIENT_ID,
              clientSecret: e.GSC_CLIENT_SECRET,
              refreshToken: e.GSC_REFRESH_TOKEN,
            },
            force,
            previous
          );
      } catch {
        receipt = { state: 'retry', code: 'unavailable' };
      }
      const attempts =
        receipt.state === 'retry' ? (previous?.attempts ?? 0) + 1 : 0;
      state.receipts[name] = {
        ...receipt,
        attempts,
        next: attempts
          ? Date.now() + Math.min(86400000, 900000 * 2 ** (attempts - 1))
          : undefined,
      };
    })
  );
}

export type Action =
  | 'verify'
  | 'run'
  | 'submit'
  | 'retry'
  | 'cancel'
  | 'configure'
  | 'scheduled';
export async function runOps(
  action: Action,
  expected?: number,
  automatic?: boolean
) {
  if (!capabilities.siteOps) throw Error('disabled');
  const { state, revision, busy } = await overview();
  if (action === 'scheduled' && (busy || !state.automatic)) return;
  if (busy || (action !== 'scheduled' && revision !== expected))
    throw new AtomicGuardError('ops_conflict');
  if (action === 'configure') state.automatic = !!automatic;
  if (action === 'cancel') state.paused = true;
  if (action === 'retry') state.paused = false;
  if (action === 'submit') {
    state.enrolled = true;
    state.paused = false;
  }
  const processQueue =
    state.enrolled &&
    !state.paused &&
    ['submit', 'retry', 'scheduled'].includes(action);
  const inspect =
    processQueue || ['verify', 'scheduled', 'run'].includes(action);
  let version = revision;
  if (inspect) {
    await saveState('run', revision, state, crypto.randomUUID());
    version++;
    try {
      state.health = await health();
      if (action !== 'verify') {
        const entries = await (await import('../discovery')).catalog();
        state.count = entries.length;
        if (processQueue)
          await deliver(
            state,
            entries,
            action === 'submit' || action === 'retry'
          );
      }
    } catch (error) {
      state.history.unshift({ at: Date.now(), action: 'failed', receipts: {} });
      state.history.length = Math.min(state.history.length, 50);
      await saveState('run', version, state);
      throw error;
    }
  }
  state.history = [
    { at: Date.now(), action, receipts: processQueue ? state.receipts : {} },
    ...state.history,
  ].slice(0, 50);
  await saveState('run', version, state);
}
