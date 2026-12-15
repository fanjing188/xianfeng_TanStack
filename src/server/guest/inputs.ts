import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { isCloudflareWorker } from '@/core/db/runtime';
import { throttle } from '@/core/guest-ledger';

import { network } from './shared';

const format = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const;
function directory(owner: string) {
  if (isCloudflareWorker || !z.uuid().safeParse(owner).success)
    throw Error('private_storage_required');
  return join(process.cwd(), 'data', 'guest-inputs', owner);
}
export async function uploadLimit(request: Request, owner: string) {
  await throttle('upload-owner:' + owner, 12, 3600000);
  await throttle('upload-ip:' + (network(request) || 'unknown'), 30, 3600000);
}
export function validRaster(ext: string, body: Uint8Array) {
  const b = Buffer.from(body);
  return ext === 'png'
    ? b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    : ext === 'jpg'
      ? b.subarray(0, 3).toString('hex') === 'ffd8ff'
      : ext === 'webp' &&
        b.subarray(0, 4).toString() === 'RIFF' &&
        b.subarray(8, 12).toString() === 'WEBP';
}
export async function putInput(owner: string, ext: string, body: Uint8Array) {
  if (!validRaster(ext, body)) throw Error('unsupported_image');
  const dir = directory(owner);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const key = randomUUID() + '.' + ext;
  await writeFile(join(dir, key), body, { flag: 'wx', mode: 0o600 });
  return { key, url: '/api/storage/guest-input?key=' + key };
}
export async function readInput(owner: string, key: string) {
  const match = /^([a-f0-9-]{36})\.(jpg|png|webp)$/.exec(key);
  if (!match || !z.uuid().safeParse(match[1]).success)
    throw Error('invalid_input');
  const file = join(directory(owner), key);
  if ((await stat(file)).mtimeMs < Date.now() - 86400000)
    throw Error('expired_input');
  return {
    body: new Uint8Array(await readFile(file)),
    type: format[match[2] as keyof typeof format],
  };
}
