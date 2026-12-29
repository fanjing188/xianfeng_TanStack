import type { ReactElement, ReactNode } from 'react';

import { DialogContent } from '@/blocks/admin-dialog';
import { Dialog, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';

// Keep every section reachable on narrow screens, including long provider names.
export function SectionTabs({
  label,
  items,
}: {
  label: string;
  items: { value: string; label: ReactNode }[];
}) {
  return (
    <TabsList
      aria-label={label}
      className="h-auto max-w-full shrink-0 flex-wrap justify-start gap-1 self-start p-1 group-data-horizontal/tabs:h-auto"
    >
      {items.map((item) => (
        <TabsTrigger
          key={item.value}
          value={item.value}
          className="h-auto min-h-9 max-w-full flex-auto px-2 py-1.5 wrap-anywhere whitespace-normal sm:px-3"
        >
          {item.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
// Single-line admin controls share the default Button, Input and SelectTrigger height.
// Multiline editors, table actions and navigation keep their own dimensions.
export const adminSelect =
  'border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 h-8 min-w-0 max-w-full rounded-lg border px-2 text-sm focus-visible:ring-3 focus-visible:outline-none disabled:opacity-50';
export const adminSelectField = `${adminSelect} block w-full`;

// The table can be narrow even on desktop (e.g. an open sidebar or a detail panel).
export const adminFilterPair =
  'grid min-w-0 grid-cols-2 items-center gap-2 @min-[42rem]/filters:flex';
export function AdminDetailDialog({
  trigger,
  title,
  children,
}: {
  trigger: ReactElement;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[90dvh] flex-col gap-3 sm:max-w-2xl"
      >
        <DialogTitle className="pr-8 leading-snug wrap-anywhere">
          {title}
        </DialogTitle>
        <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1 py-1">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}
