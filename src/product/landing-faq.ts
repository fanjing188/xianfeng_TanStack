import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';

const FAQ_KEYS = [
  'stack',
  'payment',
  'database',
  'customize',
  'license',
] as const;

export function landingFaq(locale = getLocale()) {
  return FAQ_KEYS.map((key) => ({
    question: m[`landing.faq.${key}.question`]({}, { locale }),
    answer: m[`landing.faq.${key}.answer`]({}, { locale }),
  }));
}
