import { R2Provider, StorageManager } from '@/core/storage';
import { publicImageType, siteStorage } from '@/core/storage/site';
import { getAllConfigs, type ConfigMap } from '@/modules/config/service';

export function storageProvider(configs: ConfigMap, privateOnly = false) {
  const site = siteStorage();
  if (privateOnly && !site) return null;
  // Never sign a request to a DB-selected endpoint with an unrelated
  // deployment credential. Select the whole connection as one profile.
  const r2 = Boolean(configs.r2_access_key || configs.r2_secret_key);
  const accessKeyId = r2 ? configs.r2_access_key : configs.storage_access_key;
  const secretAccessKey = r2
    ? configs.r2_secret_key
    : configs.storage_secret_key;
  const bucket =
    site?.bucket || (r2 ? configs.r2_bucket_name : configs.storage_bucket);
  const publicDomain = r2 ? configs.r2_domain : configs.storage_public_domain;
  const endpoint = r2 ? configs.r2_endpoint : configs.storage_endpoint;
  const accountId = r2 ? configs.r2_account_id || '' : '';
  if (
    site &&
    (configs.r2_domain ||
      configs.storage_public_domain ||
      (!endpoint && !/^[a-z0-9-]+$/i.test(accountId)) ||
      !accessKeyId ||
      !secretAccessKey)
  )
    throw Error('private_bucket_required');
  if (!bucket || !accessKeyId || !secretAccessKey || (!r2 && !endpoint))
    return null;
  return new R2Provider({
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    scope: site && { root: site.root, privateOnly },
    uploadPath: configs.r2_upload_path,
    region: r2 ? 'auto' : configs.storage_region || 'auto',
    endpoint,
    publicDomain,
  });
}

export async function isStorageConfigured(): Promise<boolean> {
  try {
    return !!storageProvider(await getAllConfigs());
  } catch {
    return false;
  }
}

export async function getStorage(): Promise<StorageManager | null> {
  const provider = storageProvider(await getAllConfigs());
  if (!provider) return null;
  const manager = new StorageManager();
  manager.addProvider(provider, true);
  return manager;
}

export async function privateGuestStorage() {
  return siteStorage() ? storageProvider(await getAllConfigs(), true) : null;
}

export async function publicProjectImage(key: string) {
  const type = publicImageType(key);
  if (!type || !siteStorage()) return null;
  const provider = storageProvider(await getAllConfigs());
  const file = await provider?.readObject(key);
  if (!file?.ok || !file.body || file.headers.get('content-type') !== type)
    return null;
  return { body: file.body, type };
}
