import { envConfigs } from '@/config';
import { getLocale } from '@/paraglide/runtime.js';

import { faqScripts } from './faq';
import { publicLinks, publicUrl } from './public-links';
import { toolCopy, tools } from './tools';

export function toolHead(id: string) {
  const tool = tools.find((t) => t.id === id);
  if (!tool) throw new Error('Unregistered tool: ' + id);
  const locale = getLocale();
  const copy = toolCopy(tool, locale);
  const canonical = publicUrl(tool.path, locale);
  return {
    meta: [
      { title: copy.title + ' · ' + envConfigs.app_name },
      { name: 'description', content: copy.description },
      ...(!tool.indexable ? [{ name: 'robots', content: 'noindex' }] : []),
    ],
    links: publicLinks(tool.path, locale),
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
          ...faqScripts(copy.faq),
        ]
      : [],
  };
}
