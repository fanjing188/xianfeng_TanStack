import { createFileRoute } from '@tanstack/react-router';
import { businessSession } from '@/server/guest/identity';
import { readInput } from '@/server/guest/inputs';

import { respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  try {
    const session = await businessSession(request, 'read');
    if (!session || !('guest' in session)) throw Error();
    const { body, type } = await readInput(
      session.user.id,
      new URL(request.url).searchParams.get('key') ?? ''
    );
    return new Response(body, {
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Type': type,
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    });
  } catch {
    return respErr('not_found', { status: 404 });
  }
}
export const Route = createFileRoute('/api/storage/guest-input')({
  server: { handlers: { GET } },
});
