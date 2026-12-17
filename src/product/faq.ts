import type { FaqItem } from './tools';

export function faqScripts(items?: readonly FaqItem[]) {
  if (!items?.length) return [];
  return [
    {
      type: 'application/ld+json',
      children: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map(({ question, answer }) => ({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      }).replaceAll('<', '\\u003c'),
    },
  ];
}
