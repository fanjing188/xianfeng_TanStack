import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { localizedDiscoveryPages } from '@/product/navigation';
import { publicUrl } from '@/product/public-links';

import { envConfigs } from '@/config';
import { baseLocale, locales } from '@/paraglide/runtime.js';
import { getLocalPosts, mergePosts } from '@/content/posts';

export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: async () => {
        const { app_url, app_name, app_description } = envConfigs;

        let posts = capabilities.blog ? getLocalPosts(baseLocale) : [];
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
            posts = mergePosts(dbPosts, posts);
          } catch {
            // Database unreachable — local posts still listed.
          }

        const lines: string[] = [
          `# ${app_name}`,
          '',
          `> ${app_description}`,
          '',
          '## Pages',
          '',
          ...locales.flatMap((locale) =>
            localizedDiscoveryPages(locale).map(
              (page) =>
                `- [${page.title}](${publicUrl(page.path, locale)}): ${page.description}`
            )
          ),
        ];

        if (posts.length > 0) {
          lines.push('', '## Blog Posts', '');
          for (const post of posts) {
            lines.push(
              `- [${post.title}](${app_url}/blog/${post.slug}): ${post.description}`
            );
          }
        }

        lines.push('');

        return new Response(lines.join('\n'), {
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      },
    },
  },
});
