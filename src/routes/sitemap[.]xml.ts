import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const part = new URL(request.url).searchParams.get('part');
        if (part !== null && !/^[1-9]\d{0,5}$/.test(part))
          return new Response(null, { status: 404 });
        return (await import('@/server/discovery')).sitemapResponse(
          Number(part)
        );
      },
    },
  },
});
