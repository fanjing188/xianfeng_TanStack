import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { headers } from '@/server/rewards/identity';

import { list } from '@/modules/rewards/service';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    return respData(
      await list((await businessSession(request, 'read'))?.user.id),
      { headers }
    );
  } catch {
    return respErr('reward_unavailable', { headers, status: 503 });
  }
}
export const Route = createFileRoute('/api/rewards')({
  server: { handlers: { GET } },
});
