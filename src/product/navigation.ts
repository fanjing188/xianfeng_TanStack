import { capabilities } from './capabilities';
import { indexedTools, publicTools, toolCopy } from './tools';

export const toolNavigation = (locale: string) =>
  publicTools.map((t) => ({ href: t.path, label: toolCopy(t, locale).title }));
export const localizedDiscoveryPages = (locale: string) => [
  ...(capabilities.legacy || publicTools.length !== 1
    ? [
        {
          path: '',
          title: locale === 'zh' ? '首页' : 'Home',
          description: locale === 'zh' ? '站点首页' : 'Landing page',
        },
      ]
    : []),
  ...(capabilities.billing
    ? [
        {
          path: '/pricing',
          title: locale === 'zh' ? '定价' : 'Pricing',
          description: locale === 'zh' ? '套餐与价格' : 'Pricing plans',
        },
      ]
    : []),
  ...(capabilities.blog
    ? [
        {
          path: '/blog',
          title: locale === 'zh' ? '博客' : 'Blog',
          description:
            locale === 'zh' ? '文章与指南' : 'Blog posts and articles',
        },
      ]
    : []),
  {
    path: '/privacy-policy',
    title: locale === 'zh' ? '隐私政策' : 'Privacy policy',
    description:
      locale === 'zh' ? '数据与隐私说明' : 'Data and privacy practices',
  },
  {
    path: '/terms-of-service',
    title: locale === 'zh' ? '服务条款' : 'Terms of service',
    description:
      locale === 'zh' ? '服务使用条款' : 'Terms for using the service',
  },
  ...indexedTools.map((t) => ({ path: t.path, ...toolCopy(t, locale) })),
];

export const discoveryPages = localizedDiscoveryPages('en');
