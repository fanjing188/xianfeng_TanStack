import { createFileRoute } from '@tanstack/react-router';
import { googleHttp } from '@/server/traffic/google-http';

import { respErr } from '@/lib/resp';

export const Route = createFileRoute('/api/traffic-google/callback')({
  server: {
    handlers: {
      GET: ({ request }) =>
        googleHttp.callback(request).catch(() =>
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
