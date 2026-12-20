import { createFileRoute } from '@tanstack/react-router';
import { trafficBusinessEvents } from '@/product/traffic';
import { sameOrigin } from '@/server/guest/shared';
import {
  trafficNetworkHash,
  trafficSamplePath,
} from '@/server/traffic/collector';
import { z } from 'zod';

import { upgradeVisitFromBeacon } from '@/modules/traffic/service';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';
import type { TrafficBeaconPayload } from '@/lib/traffic-types';

const MAX_BODY_BYTES = 2048;
const beaconSchema: z.ZodType<TrafficBeaconPayload> = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(200)
    .regex(/^\/(?!\/)[^?#\\\u0000-\u001f\u007f]*$/u),
  stage: z.enum(['load', 'engage']),
  dwellMs: z.number().int().min(0).max(86_400_000),
  visible: z.boolean(),
  webdriver: z.boolean(),
  outerZero: z.boolean(),
  softwareWebgl: z.boolean(),
  pointerMoved: z.boolean(),
  scrolled: z.boolean(),
  keyPressed: z.boolean(),
  touched: z.boolean(),
  businessAction: z.enum(trafficBusinessEvents).optional(),
  noLanguages: z.boolean(),
  hasChromeRuntime: z.boolean().optional(),
  firstInteractionMs: z
    .number()
    .int()
    .min(0)
    .max(86_400_000)
    .nullable()
    .optional(),
  screenWidth: z.number().int().min(0).max(100_000).optional(),
  screenHeight: z.number().int().min(0).max(100_000).optional(),
  referrerHost: z
    .string()
    .max(253)
    .regex(/^[a-z\d.:[\]-]+$/i)
    .optional(),
});

async function readBeacon(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function POST({ request }: { request: Request }) {
  if (!sameOrigin(request)) return respErr('Forbidden', { status: 403 });
  const networkHash = trafficNetworkHash(request);
  const limited = enforceMinIntervalRateLimit(request, {
    intervalMs: 300,
    keyPrefix: 'traffic-beacon',
    extraKey: networkHash || 'unavailable',
  });
  if (limited) return limited;
  const payload = beaconSchema.safeParse(await readBeacon(request));
  if (!payload.success) return respErr('Invalid beacon', { status: 400 });
  const { data: beacon } = payload;
  return respData(
    await upgradeVisitFromBeacon({
      networkHash,
      path: trafficSamplePath(beacon.path),
      beacon,
    }),
    { headers: { 'cache-control': 'no-store' } }
  );
}

export const Route = createFileRoute('/api/analytics/collect')({
  server: { handlers: { POST } },
});
