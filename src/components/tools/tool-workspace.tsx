import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export function ToolWorkspace({
  layout = 'single',
  children,
  upload,
  result,
}: {
  layout?: 'single' | 'split' | 'upload';
  children?: ReactNode;
  upload?: ReactNode;
  result?: ReactNode;
}) {
  const columns = layout !== 'single' && children != null && result != null;
  return (
    <div
      data-slot="tool-workspace"
      data-layout={layout}
      className={cn(
        'grid min-w-0 grid-cols-1 gap-[var(--tool-gap,1rem)]',
        columns && 'md:grid-cols-2',
        columns &&
          layout === 'upload' &&
          'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'
      )}
    >
      {upload != null && <div className="col-span-full min-w-0">{upload}</div>}
      {children}
      {result}
    </div>
  );
}

function PanelHeading({
  title,
  description,
}: {
  title?: ReactNode;
  description?: ReactNode;
}) {
  if (!title && !description) return null;
  return (
    <header className="space-y-1">
      {title && <h2 className="text-base font-semibold">{title}</h2>}
      {description && (
        <p className="text-muted-foreground text-sm leading-relaxed">
          {description}
        </p>
      )}
    </header>
  );
}

const panelClass =
  'bg-card text-card-foreground flex min-w-0 flex-col gap-[var(--tool-gap,1rem)] rounded-xl border p-[var(--tool-padding,1rem)]';

export function ParameterPanel({
  title,
  description,
  children,
  footer,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section data-slot="tool-parameters" className={panelClass}>
      <PanelHeading title={title} description={description} />
      {children}
      {footer && <div className="mt-auto border-t pt-4">{footer}</div>}
    </section>
  );
}

export function ResultPanel({
  title,
  description,
  children,
  actions,
  busy,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
}) {
  return (
    <section
      data-slot="tool-results"
      className={panelClass}
      data-busy={busy || undefined}
    >
      <PanelHeading title={title} description={description} />
      {children}
      {actions && <div className="mt-auto border-t pt-4">{actions}</div>}
    </section>
  );
}

export function ResultActions({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="tool-actions"
      className="flex flex-wrap items-center gap-2 [&_[data-slot=button]]:min-h-10"
    >
      {children}
    </div>
  );
}
