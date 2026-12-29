export const PUBLIC_CACHE = 'public, max-age=31536000, immutable';
export const PRIVATE_CACHE = 'private, no-store';

export const rasterTypes = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
} as const;

export function publicImageType(key: string) {
  const ext = /^[a-f0-9]{32}\.([a-z]{3,4})$/.exec(key)?.[1];
  return ext && Object.hasOwn(rasterTypes, ext)
    ? rasterTypes[ext as keyof typeof rasterTypes]
    : undefined;
}

const rootPattern = /^[a-z0-9][a-z0-9-]{0,62}$/;
export function siteStorage() {
  const { SITE_STORAGE_BUCKET: bucket, SITE_STORAGE_ROOT: root } = process.env;
  if (bucket === undefined && root === undefined) return;
  if (
    !root ||
    !rootPattern.test(root) ||
    !bucket ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)
  )
    throw Error('invalid_site_storage');
  return { bucket, root };
}

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const guestKey = new RegExp('^' + uuid + '/' + uuid + '\\.(jpg|png|webp)$');

export function projectPath(
  scope: { root: string; privateOnly: boolean },
  key: string
) {
  if (!rootPattern.test(scope.root)) throw Error('invalid_site_storage');
  if (scope.privateOnly ? !guestKey.test(key) : !publicImageType(key))
    throw Error('invalid_object_key');
  return scope.root + (scope.privateOnly ? '/private/guest-inputs' : '/public');
}
