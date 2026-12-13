import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { signWaffoRequest } from '@/lib/waffo-signature';

import type {
  ModerationImage,
  ModerationProvider,
  ModerationVerdict,
} from './index';
import { seeApiImageSupported } from './seeapi-image';
import { webpForReview } from './webp-review';

export type ModerationProviderId = 'openai' | 'apimart' | 'seeapi' | 'waffo';

type Credentials = {
  apiKey?: string;
  merchantId?: string;
  privateKey?: string;
};

type Item = string | ModerationImage;
type ReviewContext = Parameters<ModerationProvider['review']>[1];
type CheckItem = (
  item: Item,
  index: number,
  context: ReviewContext
) => Promise<ModerationVerdict>;

const OPENAI_URL = 'https://api.openai.com/v1/moderations';
const APIMART_URL = 'https://api.apimart.ai/v1/moderations';
const SEEAPI_URL = 'https://api.seeapi.com/v1/inferences';
const WAFFO_PATH = '/v1/actions/verification/scan-prompt';
const WAFFO_URL = 'https://api.waffo.ai' + WAFFO_PATH;

const omniResponse = z.object({
  results: z.tuple([z.object({ flagged: z.boolean() })]),
});

const seeApiResponse = z.object({
  id: z.string().regex(/^task_[a-zA-Z0-9_-]+$/),
  status: z.string(),
  result: z
    .object({
      type: z.literal('json'),
      data: z.object({ flagged: z.boolean() }),
    })
    .nullish(),
  error: z.unknown().optional(),
});

const waffoResponse = z.object({
  data: z.object({
    action: z.enum(['allow', 'block', 'review']),
    requestId: z.string().trim().min(1).max(191),
  }),
  errors: z.array(z.unknown()).max(0).optional(),
});

function dataUrl(image: ModerationImage): string {
  const { buffer, byteOffset, byteLength } = image.bytes;
  return `data:${image.mimeType};base64,${Buffer.from(buffer, byteOffset, byteLength).toString('base64')}`;
}

function itemProvider(check: CheckItem): ModerationProvider {
  return {
    async review({ texts, images }, context) {
      const items: Item[] = [...texts, ...images];
      const verdicts: ModerationVerdict[] = items.map(() => 'unavailable');
      const reviewContext = {
        ...context,
        requestKey: context.requestKey ?? randomUUID(),
      };
      let next = 0;
      const worker = async () => {
        while (next < items.length && !context.signal.aborted) {
          const index = next++;
          try {
            verdicts[index] = await check(items[index], index, reviewContext);
          } catch {
            // Errors may contain credentials or content. Return a status only.
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(items.length, 4) }, worker)
      );
      return verdicts;
    },
  };
}

function bearerHeaders(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

function omniProvider(
  id: 'openai' | 'apimart',
  apiKey: string
): ModerationProvider {
  const url = id === 'openai' ? OPENAI_URL : APIMART_URL;
  return itemProvider(async (item, _index, { signal }) => {
    const input =
      typeof item === 'string'
        ? item
        : [{ type: 'image_url', image_url: { url: dataUrl(item) } }];
    const response = await fetch(url, {
      method: 'POST',
      headers: bearerHeaders(apiKey),
      redirect: 'error',
      signal,
      body: JSON.stringify({
        model: 'omni-moderation-latest',
        input,
        ...(id === 'apimart' ? { stream: false } : {}),
      }),
    });
    if (!response.ok) return 'unavailable';
    const parsed = omniResponse.safeParse(await response.json());
    if (!parsed.success) return 'unavailable';
    return parsed.data.results[0].flagged ? 'block' : 'allow';
  });
}

function getPollDelay(response: Response, backoff: number) {
  const header = response.headers.get('Retry-After');
  if (header && /^\d+$/.test(header))
    return Math.max(backoff, Number(header) * 1000);
  const until = header ? Date.parse(header) : NaN;
  return Number.isFinite(until)
    ? Math.max(backoff, until - Date.now())
    : backoff;
}

function seeApiProvider(apiKey: string): ModerationProvider {
  const provider = itemProvider(
    async (item, index, { phase, requestKey, signal }) => {
      const text = typeof item === 'string';
      if (typeof item !== 'string' && item.mimeType === 'image/webp') {
        try {
          item = {
            bytes: await webpForReview(item.bytes, signal),
            mimeType: 'image/png',
          };
        } catch {
          return { decision: 'unavailable', unsupported: !signal.aborted };
        }
      }
      if (
        typeof item === 'string'
          ? item.length > 20_000
          : !seeApiImageSupported(item)
      ) {
        return { decision: 'unavailable', unsupported: true };
      }
      const body = JSON.stringify({
        model: text ? 'text-nsfw-filter' : 'nsfw-filter-2',
        endpoint: text ? 'text-moderation' : 'image-moderation',
        provider: 'seeapi',
        input:
          typeof item === 'string'
            ? { text: item }
            : { image_url: dataUrl(item), strict_special_care: true },
      });
      const idempotencyKey = createHash('sha256')
        .update(JSON.stringify([phase, requestKey, index]))
        .update(body)
        .digest('hex');
      const headers = bearerHeaders(apiKey);
      let response = await fetch(SEEAPI_URL, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': idempotencyKey },
        redirect: 'manual',
        signal,
        body,
      });
      let taskId: string | undefined;
      let backoff = 500;
      while (response.ok) {
        const parsed = seeApiResponse.safeParse(await response.json());
        if (!parsed.success || parsed.data.error) return 'unavailable';
        const { id, status, result } = parsed.data;
        if (taskId && id !== taskId) return 'unavailable';
        if (status === 'succeeded') {
          if (!result) return 'unavailable';
          return {
            decision: result.data.flagged ? 'block' : 'allow',
            requestId: id,
          };
        }
        if (status !== 'queued' && status !== 'processing')
          return 'unavailable';
        taskId = id;
        await delay(getPollDelay(response, backoff), undefined, { signal });
        backoff = Math.min(backoff * 2, 4_000);
        response = await fetch(`${SEEAPI_URL}/${encodeURIComponent(id)}`, {
          headers,
          redirect: 'manual',
          signal,
        });
      }
      return 'unavailable';
    }
  );
  return { ...provider, timeoutMs: 30_000 };
}

function waffoProvider(
  merchantId: string,
  privateKey: string
): ModerationProvider {
  return itemProvider(async (item, _index, { phase, signal }) => {
    if (phase !== 'input' || typeof item !== 'string') {
      return { decision: 'unavailable', unsupported: true };
    }
    const body = JSON.stringify({ prompt: item, semantic: 'enforce' });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = signWaffoRequest(WAFFO_PATH, timestamp, body, privateKey);
    const response = await fetch(WAFFO_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Merchant-Id': merchantId,
        'X-Timestamp': timestamp,
        'X-Signature': signature,
      },
      body,
      redirect: 'manual',
      signal,
    });
    if (!response.ok) return 'unavailable';
    const parsed = waffoResponse.safeParse(await response.json());
    if (!parsed.success) return 'unavailable';
    const { action, requestId } = parsed.data.data;
    if (action === 'review') {
      return { decision: 'unavailable', requestId, pending: true };
    }
    return { decision: action, requestId };
  });
}

export function createModerationProvider(
  id: ModerationProviderId,
  credentials: Credentials
): ModerationProvider {
  const apiKey = credentials.apiKey?.trim() ?? '';
  switch (id) {
    case 'openai':
    case 'apimart':
      return omniProvider(id, apiKey);
    case 'seeapi':
      return seeApiProvider(apiKey);
    case 'waffo':
      return waffoProvider(
        credentials.merchantId?.trim() ?? '',
        credentials.privateKey ?? ''
      );
  }
}
