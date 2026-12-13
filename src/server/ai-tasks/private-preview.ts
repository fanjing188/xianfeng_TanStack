import type { ModeratedResultStorage } from './moderation';

type PrivateReader = Pick<ModeratedResultStorage, 'getReadUrl'>;
const readers = new Map<string, PrivateReader>();
export function registerPrivateTaskReader(
  typeKey: string,
  reader: PrivateReader
) {
  if (readers.has(typeKey)) throw new Error('Duplicate private task reader');
  readers.set(typeKey, reader);
}
export async function getPrivateTaskReadUrl(typeKey: string, key: string) {
  if (!/^moderated-ai\/[\w-]+\/[\w-]+$/.test(key)) return '';
  try {
    const url = await readers.get(typeKey)?.getReadUrl(key);
    if (!url) return '';
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.href
      : '';
  } catch {
    return '';
  }
}
