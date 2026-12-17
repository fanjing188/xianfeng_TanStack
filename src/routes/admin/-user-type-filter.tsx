import { m } from '@/paraglide/messages.js';

export function UserTypeFilter({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <select
      aria-label={m['admin.identity.filter']()}
      className={
        className ??
        'border-input bg-background h-8 min-w-0 rounded-md border px-2 text-sm'
      }
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">
        {m['admin.identity.filter']()} · {m['admin.analytics.any']()}
      </option>
      <option value="user">{m['admin.identity.registered']()}</option>
      <option value="guest">{m['admin.identity.guest']()}</option>
    </select>
  );
}
