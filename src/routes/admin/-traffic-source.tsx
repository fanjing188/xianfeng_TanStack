import { sourceInfo, type Channel } from '@/lib/traffic-channels';
import { m } from '@/paraglide/messages.js';

export const channelLabels: Record<Channel, () => string> = {
  search: m['admin.traffic.reports.search'],
  ai: m['admin.traffic.reports.ai'],
  social: m['admin.traffic.reports.social'],
  referral: m['admin.traffic.reports.referral'],
  email: m['admin.traffic.reports.email'],
  internal: m['admin.traffic.reports.internal'],
  unknown: m['admin.traffic.direct'],
};

export function sourceDisplayName(host: string) {
  const { channel } = sourceInfo(host);
  return channel === 'internal' || channel === 'unknown'
    ? channelLabels[channel]()
    : host;
}

export function SourceName({ host }: { host?: string | null }) {
  const value = host ?? '';
  return (
    <span
      className="inline-flex max-w-full min-w-0 text-left"
      title={
        value === 'internal'
          ? undefined
          : value || m['admin.traffic.direct_hint']()
      }
    >
      <span className="max-w-60 min-w-0 truncate">
        {sourceDisplayName(value)}
      </span>
    </span>
  );
}
