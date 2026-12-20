import { createFileRoute } from '@tanstack/react-router';
import { googleHttp } from '@/server/traffic/google-http';

import { respErr } from '@/lib/resp';

export const Route = createFileRoute('/api/traffic-google/')({
  server: {
    handlers: {
      GET: ({ request }) =>
        googleHttp.status(request).catch(() =>
          respErr('Google connection unavailable', {
            status: 500,
            headers: {
              'Cache-Control': 'no-store',
              'Referrer-Policy': 'no-referrer',
            },
          })
        ),
      POST: ({ request }) =>
        googleHttp.mutate(request).catch(() =>
          respErr('Google connection unavailable', {
            status: 500,
            headers: {
              'Cache-Control': 'no-store',
              'Referrer-Policy': 'no-referrer',
            },
          })
        ),
    },
  },
});
