import { Link } from '@tanstack/react-router';

import {
  creditFeatureLabel,
  creditModeLabel,
  creditToolLabel,
  type CreditFeature,
} from '@/lib/credit-labels';
import { Badge } from '@/components/ui/badge';

import { CopyButton } from './-copy-button';

export function AdminCreditFeature({
  feature,
}: {
  feature?: CreditFeature | null;
}) {
  if (feature?.kind === 'ai_tool') {
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="flex items-center gap-2">
          <Badge variant="secondary">{creditToolLabel(feature)}</Badge>
          {feature.mode && (
            <span className="text-muted-foreground text-xs">
              {creditModeLabel(feature.mode)}
            </span>
          )}
        </div>
        {feature.taskId && (
          <div className="flex items-center gap-1">
            <span
              className="text-muted-foreground font-mono text-xs"
              title={feature.taskId}
            >
              {feature.taskId.length > 12
                ? `${feature.taskId.slice(0, 12)}…`
                : feature.taskId}
            </span>
            <CopyButton value={feature.taskId} />
          </div>
        )}
      </div>
    );
  }

  if (feature?.kind === 'order') {
    const label = creditFeatureLabel(feature);
    return (
      <div className="flex flex-col items-start gap-1">
        {label && <span className="text-sm">{label}</span>}
        <Link
          to="/admin/payments"
          search={{ search: feature.orderNo }}
          className="text-primary font-mono text-xs underline-offset-2 hover:underline"
        >
          {feature.orderNo}
        </Link>
      </div>
    );
  }

  return (
    <span className="text-muted-foreground text-sm">
      {creditFeatureLabel(feature) || '—'}
    </span>
  );
}
