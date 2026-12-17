import { envConfigs } from '@/config';
import { baseLocale, locales, localizeUrl } from '@/paraglide/runtime.js';

export type PublicLocale = (typeof locales)[number];

export function publicUrl(path: string, locale: PublicLocale) {
  const origin =
    typeof window === 'undefined' ? envConfigs.app_url : window.location.origin;
  return localizeUrl(new URL(path || '/', origin), { locale }).href;
}

export function publicLinks(path: string, locale: PublicLocale) {
  return [
    { rel: 'canonical', href: publicUrl(path, locale) },
    ...locales.map((lang) => ({
      rel: 'alternate',
      hrefLang: lang,
      href: publicUrl(path, lang),
    })),
    {
      rel: 'alternate',
      hrefLang: 'x-default',
      href: publicUrl(path, baseLocale),
    },
  ];
}
