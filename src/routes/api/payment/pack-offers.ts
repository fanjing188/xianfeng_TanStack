import { createFileRoute } from '@tanstack/react-router';
import { listPackOffers } from '@/server/payment/pack-offers';

import { respData, respErr } from '@/lib/resp';

async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    return respData(await listPackOffers(), { headers });
  } catch {
    return respErr('Could not load purchase offers', { status: 503, headers });
  }
}

export const Route = createFileRoute('/api/payment/pack-offers')({
  server: { handlers: { GET } },
});
