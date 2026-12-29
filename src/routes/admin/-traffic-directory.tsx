import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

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
import { toolbarSelect } from './-traffic-toolbar';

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
      className={toolbarSelect}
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

export function DetailSection({
  title,
  basis,
  children,
  defaultOpen = false,
}: {
  title: string;
  basis?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section className="min-w-0" aria-label={title}>
      <h3>
        <button
          type="button"
          className="hover:bg-muted/50 flex min-h-12 w-full cursor-pointer items-center gap-2 px-4 py-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            {title}
            {basis && (
              <span className="text-muted-foreground text-xs font-normal">
                {basis}
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden
            className={open ? 'size-4 shrink-0 rotate-180' : 'size-4 shrink-0'}
          />
        </button>
      </h3>
      <div id={id} hidden={!open} className="min-w-0 px-4 pt-1 pb-4">
        {open && children}
      </div>
    </section>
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
            <dd className="text-lg font-semibold wrap-anywhere tabular-nums">
              {typeof value === 'number' ? count(value) : value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
