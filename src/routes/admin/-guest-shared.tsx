import { tDynamic } from '@/core/i18n/dynamic';
import { imageTools } from '@/config/ai-tools';
import type { Campaign, Policy } from '@/lib/guest-policy';
import { cn } from '@/lib/utils';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';

export type Activity = Campaign & { id: string; revision: number };
export type GuestPolicy = Policy & { revision: number };
export type CampaignStats = {
  daySpent: number;
  dayHeld: number;
  dayCount: number;
  totalAttempts: number;
  successAttempts: number;
  occupied?: number;
};
export type Attempt = {
  id: string;
  owner: string;
  keys: string[];
  campaign: string;
  state: string;
  cost: number;
  created: string;
  model: string | null;
  tool: string | null;
  taskStatus: string | null;
  guestEmail: string | null;
  isPaid: boolean;
};
export type Report = {
  cfg: GuestPolicy;
  ready?: {
    network: boolean;
    verification: boolean;
    turnstileSecret: boolean;
    email: boolean;
  };
  campaigns: Activity[];
  today: string;
  trend: { day: string; attempts: number; success: number; spent: number }[];
  campaignStats: Record<string, CampaignStats>;
  budgets: { id: string; held: number; spent: number }[];
  attempts: Attempt[];
  events: { id: string; owner: string; created: string; reason: string }[];
  blocks: { id: string; data: string }[];
  visitors: {
    id: string;
    created: string;
    verified: string | null;
    email: string | null;
    purchases: number;
  }[];
  total: number;
  participants: number;
  paid: number;
  paidVisitors: number;
};

export type Restrict = (id: string, hours: number) => void;

export function dollars(cents: number) {
  return '$' + (cents / 100).toFixed(2);
}

export function money(cents: number) {
  return `${dollars(cents)} (${cents}¢)`;
}

export function relativeTime(date: string, now: number) {
  const minutes = (Date.parse(date) - now) / 60_000;
  const format = new Intl.RelativeTimeFormat(getLocale(), {
    numeric: 'always',
  });
  if (Math.abs(minutes) >= 1440)
    return format.format(Math.trunc(minutes / 1440), 'day');
  if (Math.abs(minutes) >= 60)
    return format.format(Math.trunc(minutes / 60), 'hour');
  return format.format(
    Math.sign(minutes) * Math.ceil(Math.abs(minutes)),
    'minute'
  );
}

export function toolName(tool: string) {
  const definition = imageTools.byId.get(tool);
  if (!definition) return tool;
  const key = 'admin.aiTools.tool.' + definition.key;
  const label = tDynamic(key);
  return label === key ? tool : label;
}

export function activityStatus(status: Campaign['status']) {
  return {
    draft: m['guest.admin.draft'](),
    active: m['guest.admin.running'](),
    paused: m['guest.admin.suspended'](),
    ended: m['guest.admin.ended'](),
  }[status];
}

export const badgeTone = {
  green:
    'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  amber:
    'border-amber-500/25 bg-amber-500/10 text-amber-900 dark:text-amber-300',
};

export function ActivityBadge({ status }: { status: Campaign['status'] }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        status === 'active' && badgeTone.green,
        status === 'paused' && badgeTone.amber
      )}
    >
      {activityStatus(status)}
    </Badge>
  );
}

export function Quota({
  label,
  used,
  limit,
  detail,
  alert = 80,
}: {
  label: string;
  used: number;
  limit: number;
  detail: string;
  alert?: number;
}) {
  const percent = (100 * used) / limit;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium">{label}</span>
        <span
          className={cn(
            'text-muted-foreground text-xs tabular-nums',
            percent >= alert && 'text-destructive'
          )}
        >
          {detail}
        </span>
      </div>
      <Progress
        aria-label={label}
        value={Math.min(100, percent)}
        className={cn(
          '[&_[data-slot=progress-track]]:h-2',
          percent >= alert &&
            '[&_[data-slot=progress-indicator]]:bg-destructive'
        )}
      />
    </div>
  );
}
