import { ExternalLink } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';

export function UserSignupSource({
  source,
  utmSource,
  utmMedium,
  utmCampaign,
  referrer,
}: {
  source: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  referrer: string;
}) {
  if (utmSource?.trim()) {
    const details = [
      utmMedium && `utm_medium: ${utmMedium}`,
      utmCampaign && `utm_campaign: ${utmCampaign}`,
      referrer,
    ].filter(Boolean);

    return (
      <Badge variant="secondary" title={details.join('\n')}>
        UTM · {source}
      </Badge>
    );
  }

  return source ? (
    <Badge variant="outline" title={referrer}>
      {source}
      <ExternalLink
        aria-label={m['admin.users.source_external']()}
        className="size-3"
      />
    </Badge>
  ) : (
    <span className="text-muted-foreground">
      {m['admin.users.source_none']()}
    </span>
  );
}
