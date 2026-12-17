import { createFileRoute } from '@tanstack/react-router';
import { capabilities } from '@/product/capabilities';
import { landingFaq } from '@/product/landing-faq';
import { localizedDiscoveryPages } from '@/product/navigation';
import { publicUrl } from '@/product/public-links';

import { envConfigs } from '@/config';
import { baseLocale, locales } from '@/paraglide/runtime.js';
import { getLocalPosts, mergePosts } from '@/content/posts';

export const Route = createFileRoute('/llms-full.txt')({
  server: {
    handlers: {
      GET: async () => {
        const { app_url, app_name, app_description } = envConfigs;

        const lines: string[] = [
          `# ${app_name}`,
          '',
          `> ${app_description}`,
          '',
          '## Pages',
          '',
          ...locales.flatMap((locale) =>
            localizedDiscoveryPages(locale).flatMap((page) => {
              const faq =
                'faq' in page
                  ? page.faq
                  : page.path === '' && capabilities.legacy
                    ? landingFaq(locale)
                    : [];
              return [
                `- [${page.title}](${publicUrl(page.path, locale)}): ${page.description}`,
                ...(faq ?? []).map(
                  ({ question, answer }) => `  - ${question} — ${answer}`
                ),
              ];
            })
          ),
        ];

        let posts = capabilities.blog ? getLocalPosts(baseLocale) : [];
        if (capabilities.blog)
          try {
            const { listPublishedArticles, findPublishedBySlug } =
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

            if (posts.length > 0) {
              lines.push('', '## Blog Posts', '');

              for (const post of posts) {
                lines.push(`### ${post.title}`, '');
                lines.push(`URL: ${app_url}/blog/${post.slug}`);
                if (post.description)
                  lines.push(`Description: ${post.description}`);
                lines.push('');

                if (post.source === 'db') {
                  const detail = await findPublishedBySlug(post.slug).catch(
                    () => null
                  );
                  if (detail?.content) {
                    lines.push(detail.content, '');
                  }
                }

                lines.push('---', '');
              }
            }
          } catch {
            // Database unreachable — list local posts without content.
            if (posts.length > 0) {
              lines.push('', '## Blog Posts', '');
              for (const post of posts) {
                lines.push(`### ${post.title}`, '');
                lines.push(`URL: ${app_url}/blog/${post.slug}`);
                if (post.description)
                  lines.push(`Description: ${post.description}`);
                lines.push('', '---', '');
              }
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
