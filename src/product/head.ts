import { envConfigs } from '@/config';
import {
  baseLocale,
  getLocale,
  locales,
  localizeUrl,
} from '@/paraglide/runtime.js';

import { toolCopy, tools } from './tools';

export function toolHead(id: string) {
  const tool = tools.find((t) => t.id === id);
  if (!tool) throw new Error('Unregistered tool: ' + id);
  const locale = getLocale();
  const copy = toolCopy(tool, locale);
  const url = (lang: typeof baseLocale | (typeof locales)[number]) =>
    localizeUrl(new URL(tool.path, envConfigs.app_url), { locale: lang }).href;
  const canonical = url(locale);
  return {
    meta: [
      { title: copy.title + ' · ' + envConfigs.app_name },
      { name: 'description', content: copy.description },
      ...(!tool.indexable ? [{ name: 'robots', content: 'noindex' }] : []),
    ],
    links: [
      { rel: 'canonical', href: canonical },
      ...locales.map((lang) => ({
        rel: 'alternate',
        hrefLang: lang,
        href: url(lang),
      })),
      { rel: 'alternate', hrefLang: 'x-default', href: url(baseLocale) },
    ],
    scripts: tool.indexable
      ? [
          {
            type: 'application/ld+json',
            children: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'WebApplication',
              name: copy.title,
              description: copy.description,
              url: canonical,
              inLanguage: locale,
            }).replaceAll('<', '\\u003c'),
          },
        ]
      : [],
  };
}
