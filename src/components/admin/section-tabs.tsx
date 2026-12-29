import type { ReactNode } from 'react';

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
          className="h-auto min-h-9 max-w-full flex-auto px-3 py-1.5 wrap-anywhere whitespace-normal"
        >
          {item.label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
