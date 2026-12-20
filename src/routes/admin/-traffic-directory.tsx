import type { ReactNode } from 'react';
import { Search, X } from 'lucide-react';

import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';

import { count } from './-traffic-charts';

export const directoryLink =
  'text-primary cursor-pointer text-left underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2';

export function DirectorySearch({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label className="relative block w-40 max-w-full min-w-0 sm:w-44">
      <Search
        aria-hidden="true"
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
      />
      <Input
        type="search"
        className="h-8 pl-8"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  );
}

export function DirectorySort<Key extends string>({
  label,
  options,
  order,
  change,
}: {
  label: string;
  options: readonly (readonly [Key, string])[];
  order: Key;
  change: (key: Key) => void;
}) {
  return (
    <select
      aria-label={label}
      className="bg-background h-8 max-w-full rounded-md border px-2 text-sm"
      value={order}
      onChange={(event) => {
        const found = options.find(([key]) => key === event.target.value);
        if (found) change(found[0]);
      }}
    >
      {options.map(([key, name]) => (
        <option key={key} value={key}>
          {name} ↓
        </option>
      ))}
    </select>
  );
}

export function DirectoryDetail({
  title,
  description,
  close,
  children,
}: {
  title: ReactNode;
  description: ReactNode;
  close: () => void;
  children?: ReactNode;
}) {
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        showCloseButton={false}
        className="overflow-y-auto p-5 data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1 wrap-anywhere">
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </div>
          <SheetClose
            render={<Button variant="ghost" size="icon-sm" />}
            aria-label={m['common.action.close']()}
          >
            <X aria-hidden="true" />
          </SheetClose>
        </div>
        {children}
      </SheetContent>
    </Sheet>
  );
}

export function DirectoryMetrics({
  names,
  values,
}: {
  names: readonly string[];
  values: readonly (string | number)[];
}) {
  return (
    <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-lg border">
      {names.map((name, index) => {
        const value = values[index];
        return (
          <div key={name} className="bg-card min-w-0 p-3">
            <dt className="text-muted-foreground text-xs">{name}</dt>
            <dd className="text-lg font-semibold tabular-nums">
              {typeof value === 'number' ? count(value) : value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
