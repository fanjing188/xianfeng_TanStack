import { Check, PenLine } from 'lucide-react';

import { m } from '@/paraglide/messages.js';

export function CheckinStamps({
  day,
  periods,
  locale,
}: {
  day: string;
  periods: string[];
  locale: string;
}) {
  const today = new Date(day + 'T00:00:00Z');
  const monday = today.getTime() - ((today.getUTCDay() + 6) % 7) * 86400000;
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return (
    <section
      className="space-y-2 rounded-lg border p-3"
      aria-label={m['rewards.week']()}
    >
      <header className="flex items-center gap-2 font-medium">
        <PenLine size={16} />
        {m['rewards.week']()}
      </header>
      <ol className="grid grid-cols-7 gap-1 text-center text-xs">
        {Array.from({ length: 7 }, (_, index) => {
          const date = new Date(monday + index * 86400000);
          const key = date.toISOString().slice(0, 10);
          const checked = periods.includes(key);
          return (
            <li
              key={key}
              className="aria-[current=date]:bg-muted flex min-w-0 flex-col items-center gap-1 rounded p-1"
              data-checked={checked}
              aria-current={day === key ? 'date' : undefined}
            >
              <span>{weekday.format(date)}</span>
              <b>
                {checked ? (
                  <Check size={18} aria-label={m['rewards.claimed']()} />
                ) : (
                  date.getUTCDate()
                )}
              </b>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
