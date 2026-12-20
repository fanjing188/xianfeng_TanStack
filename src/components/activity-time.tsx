import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const serverTimeZone = () => null;
const browserTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || null;

// Only absolute instants belong here. Campaign day keys must stay in their
// original calendar (for example, a stamp for the campaign's Monday).
export function ActivityTime({
  instant,
  locale,
}: {
  instant: string;
  locale: string;
}) {
  // A deterministic UTC first render keeps server HTML and hydration in sync.
  const timeZone = useSyncExternalStore(
    subscribe,
    browserTimeZone,
    serverTimeZone
  );
  if (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(instant)) return '—';
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return '—';

  const fractional = date.getUTCMilliseconds() !== 0;
  const withSeconds = date.getUTCSeconds() !== 0 || fractional;
  if (timeZone === null) {
    const iso = date.toISOString();
    const clock = iso.slice(11, fractional ? 23 : withSeconds ? 19 : 16);
    return <time dateTime={instant}>{`${iso.slice(0, 10)} ${clock} UTC`}</time>;
  }

  const text = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined,
    fractionalSecondDigits: fractional ? 3 : undefined,
    timeZoneName: timeZone === 'UTC' ? 'short' : 'shortOffset',
  }).format(date);
  return <time dateTime={instant}>{text}</time>;
}
