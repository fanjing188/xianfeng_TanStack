import { createFileRoute } from '@tanstack/react-router';

import { PUBLIC_CACHE } from '@/core/storage/site';
import { publicProjectImage } from '@/modules/storage/service';
import { respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  const keys = new URL(request.url).searchParams.getAll('key');
  const file =
    keys.length === 1
      ? await publicProjectImage(keys[0]).catch(() => null)
      : null;
  if (!file) return respErr('not_found', { status: 404 });
  return new Response(file.body, {
    headers: {
      'Content-Type': file.type,
      'Cache-Control': PUBLIC_CACHE,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
export const Route = createFileRoute('/api/storage/public-image')({
  server: { handlers: { GET } },
});
