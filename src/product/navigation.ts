import { capabilities } from './capabilities';
import { indexedTools, publicTools, toolCopy } from './tools';

export const toolNavigation = (locale: string) =>
  publicTools.map((t) => ({ href: t.path, label: toolCopy(t, locale).title }));
export const discoveryPages = [
  ...(capabilities.legacy || publicTools.length !== 1
    ? [{ path: '', title: 'Home', description: 'Landing page' }]
    : []),
  ...(capabilities.billing
    ? [{ path: '/pricing', title: 'Pricing', description: 'Pricing plans' }]
    : []),
  ...(capabilities.blog
    ? [{ path: '/blog', title: 'Blog', description: 'Blog posts and articles' }]
    : []),
  ...indexedTools.map((t) => ({ path: t.path, ...t.en })),
];
