import type { ReactNode } from 'react';
import { CircleAlert, Inbox, LoaderCircle } from 'lucide-react';

import { Button } from '@/components/ui/button';

type StateAction = {
  label: string;
  onClick: () => void;
};

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: typeof Inbox;
  action?: ReactNode;
}) {
  return (
    <div
      data-testid="tool-status"
      className="bg-muted/35 flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center"
    >
      <Icon aria-hidden="true" className="text-muted-foreground size-5" />
      <p className="text-sm font-medium">{title}</p>
      {description && (
        <p className="text-muted-foreground max-w-prose text-sm leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ProcessingState({
  title,
  description,
  cancel,
}: {
  title: ReactNode;
  description?: ReactNode;
  cancel?: StateAction;
}) {
  return (
    <div className="bg-muted/40 flex items-start gap-3 rounded-lg border p-4">
      <LoaderCircle
        aria-hidden="true"
        className="text-primary mt-0.5 size-5 shrink-0 motion-safe:animate-spin"
      />
      <div role="status" data-testid="tool-status" className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        {description && (
          <p className="text-muted-foreground mt-1 text-sm">{description}</p>
        )}
      </div>
      {cancel && (
        <Button type="button" variant="outline" onClick={cancel.onClick}>
          {cancel.label}
        </Button>
      )}
    </div>
  );
}

export function ErrorState({
  title,
  children,
  retry,
}: {
  title?: ReactNode;
  children: ReactNode;
  retry?: StateAction;
}) {
  return (
    <div className="border-destructive/25 bg-destructive/5 text-destructive flex flex-wrap items-start gap-3 rounded-lg border p-3">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div
        role="alert"
        data-testid="tool-error"
        className="min-w-0 flex-1 text-sm"
      >
        {title && <p className="mb-1 font-medium">{title}</p>}
        {children}
      </div>
      {retry && (
        <Button type="button" variant="outline" onClick={retry.onClick}>
          {retry.label}
        </Button>
      )}
    </div>
  );
}
