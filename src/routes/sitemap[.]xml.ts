import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { discoveryPages } from '@/product/navigation';
import { publicUrl, type PublicLocale } from '@/product/public-links';

import { baseLocale, locales } from '@/paraglide/runtime.js';
import { getLocalPosts, mergePosts } from '@/content/posts';

type Entry = {
  path: string;
  lastModified?: string;
  changeFrequency: string;
  priority: number;
};

function entryXml(e: Entry, locale: PublicLocale): string {
  const alternates = locales
    .map(
      (loc) =>
        `    <xhtml:link rel="alternate" hreflang="${loc}" href="${publicUrl(e.path, loc)}"/>`
    )
    .join('\n');
  return [
    '  <url>',
    `    <loc>${publicUrl(e.path, locale)}</loc>`,
    alternates,
    e.lastModified ? `    <lastmod>${e.lastModified}</lastmod>` : null,
    `    <changefreq>${e.changeFrequency}</changefreq>`,
    `    <priority>${e.priority}</priority>`,
    '  </url>',
  ]
    .filter(Boolean)
    .join('\n');
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => {
        const entries: Entry[] = discoveryPages.map(({ path }) => ({
          path,
          changeFrequency: path === '/blog' ? 'daily' : 'weekly',
          priority: path === '' ? 1 : 0.8,
        }));

        // Blog posts: db posts merged with local MDX posts.
        if (capabilities.blog)
          try {
            const { listPublishedArticles } =
              await import('@/modules/posts/service');
            const rows = await listPublishedArticles().catch(() => []);
            const dbPosts = rows.map((row) => ({
              slug: row.slug,
              title: row.title || row.slug,
              description: row.description || '',
              createdAt: new Date(row.createdAt).toISOString(),
              source: 'db' as const,
            }));
            const posts = mergePosts(dbPosts, getLocalPosts(baseLocale));
            for (const post of posts) {
              entries.push({
                path: `/blog/${post.slug}`,
                lastModified: post.createdAt,
                changeFrequency: 'monthly',
                priority: 0.6,
              });
            }
          } catch {
            // Database unreachable — static paths + local posts still listed.
            for (const post of getLocalPosts(baseLocale)) {
              entries.push({
                path: `/blog/${post.slug}`,
                lastModified: post.createdAt,
                changeFrequency: 'monthly',
                priority: 0.6,
              });
            }
          }

        const xml = [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
          ...entries.flatMap((entry) =>
            locales.map((locale) => entryXml(entry, locale))
          ),
          '</urlset>',
          '',
        ].join('\n');

        return new Response(xml, {
          headers: { 'Content-Type': 'application/xml' },
        });
      },
    },
  },
});
