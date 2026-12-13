import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respErr } from '@/lib/resp';

const noStore = { 'Cache-Control': 'no-store' };

export function toolError(code: string, status: number) {
  return respErr(code, { status, headers: noStore });
}

export function toolRateLimit(
  request: Request,
  intervalMs: number,
  options?: { userId?: string; resource?: string }
) {
  const limited = enforceMinIntervalRateLimit(request, {
    keyPrefix: 'tool-example:' + (options?.resource ?? 'request'),
    intervalMs,
    extraKey: options?.userId,
  });
  return limited && respErr('rate_limited', limited);
}

async function readToolBody(request: Request, maxBytes: number) {
  if (Number(request.headers.get('content-length')) > maxBytes)
    return undefined;
  const reader = request.body?.getReader();
  if (!reader) return undefined;

  const body = new Uint8Array(maxBytes);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBytes) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      body.set(value, size);
      size += value.byteLength;
    }
    return body.subarray(0, size);
  } catch {
    return undefined;
  } finally {
    reader.releaseLock();
  }
}

export async function readToolJson(
  request: Request,
  maxBytes: number
): Promise<unknown> {
  const contentType = request.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') return undefined;
  const bytes = await readToolBody(request, maxBytes);
  if (!bytes) return undefined;
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}
