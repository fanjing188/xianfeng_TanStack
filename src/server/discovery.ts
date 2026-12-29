import { createHash } from 'node:crypto';
import { capabilities } from '@/product/capabilities';
import { localizedDiscoveryPages } from '@/product/navigation';
import { publicUrl, type PublicLocale } from '@/product/public-links';

import { envConfigs } from '@/config';
import type { discoveryArticles } from '@/modules/posts/service';
import {
  publicPage,
  renderSitemap,
  unavailableDiscovery,
  type PageRecord,
} from '@/lib/sitemap';
import { baseLocale, locales } from '@/paraglide/runtime.js';
import { BLOG_POST_SLUGS } from '@/content/posts';

const posts = import.meta.glob<{
  meta: {
    updated_at?: string;
    created_at: string;
    draft?: boolean;
    noindex?: boolean;
  };
}>('/src/content/posts/*.mdx', { eager: true });
const mdx = import.meta.glob<{
  meta: { updated_at?: string; draft?: boolean; noindex?: boolean };
}>('/src/content/pages/*.mdx', { eager: true });
const sources = import.meta.glob<string>(
  ['/src/content/pages/*.mdx', '/src/content/posts/*.mdx'],
  { query: '?raw', import: 'default', eager: true }
);
const revision = (...data: unknown[]) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 24);
const iso = (s: string | Date | undefined) =>
  s ? new Date(s).toISOString() : undefined;

export function publicEntries(
  rows: Awaited<ReturnType<typeof discoveryArticles>>
) {
  const entries: PageRecord[] = [];
  const origin = new URL(envConfigs.app_url).origin;
  const seen = new Set<string>();
  function add(
    path: string,
    variations: { locale: PublicLocale; modified?: string; version: string }[]
  ) {
    const translations = variations.map(({ locale }) => ({
      locale,
      url: publicUrl(path, locale),
    }));
    for (const [i, value] of variations.entries()) {
      const url = translations[i].url;
      publicPage(url, origin);
      if (seen.has(url)) throw Error('duplicate_public_url');
      seen.add(url);
      entries.push({
        url,
        version: value.version,
        modified: value.modified,
        translations,
      });
    }
  }
  const byLocale = locales.map((locale) => ({
    locale,
    pages: localizedDiscoveryPages(locale),
  }));
  const paths = new Set(
    byLocale.flatMap((item) => item.pages.map((p) => p.path))
  );
  for (const path of paths) {
    const prefix = '/src/content/pages' + path + '.';
    const isStatic = Object.keys(mdx).some((key) => key.startsWith(prefix));
    add(
      path,
      byLocale.flatMap(({ locale, pages }) => {
        const page = pages.find((p) => p.path === path);
        const key = prefix + locale + '.mdx';
        if (
          mdx[key]?.meta?.draft ||
          mdx[key]?.meta?.noindex ||
          !page ||
          (isStatic && !mdx[key])
        )
          return [];
        return [
          {
            locale,
            modified: iso(mdx[key]?.meta?.updated_at),
            version: revision(
              page,
              sources[key],
              process.env.SITE_CONTENT_VERSION,

              envConfigs.app_name
            ),
          },
        ];
      })
    );
  }
  if (capabilities.blog) {
    const fromDb = new Set(rows.map((row) => row.slug));
    for (const row of rows) {
      if (!/^[\p{L}\p{N}_-][\p{L}\p{N}._-]*$/u.test(row.slug)) continue;
      const modified = iso(row.updatedAt);
      add('/blog/' + row.slug, [
        {
          locale: baseLocale,
          modified,
          version: revision(row.id, modified, row.title, row.description),
        },
      ]);
    }
    for (const slug of BLOG_POST_SLUGS)
      if (!fromDb.has(slug)) {
        add(
          '/blog/' + slug,
          locales.flatMap((locale) => {
            const mod = posts[`/src/content/posts/${slug}.${locale}.mdx`];
            return mod && !mod.meta.draft && !mod.meta.noindex
              ? [
                  {
                    locale,
                    modified: iso(mod.meta.updated_at || mod.meta.created_at),
                    version: revision(
                      mod.meta,
                      sources[
                        '/src/content/posts/' + slug + '.' + locale + '.mdx'
                      ]
                    ),
                  },
                ]
              : [];
          })
        );
      }
  }
  return entries;
}
export async function catalog() {
  return publicEntries(
    capabilities.blog
      ? await (await import('@/modules/posts/service')).discoveryArticles()
      : []
  );
}
export async function sitemapResponse(part = 0) {
  try {
    const text = renderSitemap(
      await catalog(),
      new URL(envConfigs.app_url).origin,
      part
    );
    if (!text)
      return new Response('Not Found', {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    return new Response(text, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      },
    });
  } catch {
    return unavailableDiscovery();
  }
}
