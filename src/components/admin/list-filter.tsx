import { cn } from '@/lib/utils';

// These change the filter on a single table, without switching panels.
export function AdminListFilter<Value extends string>({
  label,
  options,
  value,
  onChange,
  optionLabel,
}: {
  label: string;
  options: readonly Value[];
  value: Value;
  onChange: (value: Value) => void;
  optionLabel: (value: Value) => string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="border-border flex min-w-0 flex-wrap gap-x-1 border-b"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn(
            'focus-visible:ring-ring -mb-px min-h-10 cursor-pointer border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-2 sm:px-4',
            option === value
              ? 'border-primary text-foreground'
              : 'text-muted-foreground hover:text-foreground border-transparent'
          )}
        >
          {optionLabel(option)}
        </button>
      ))}
    </div>
  );
}
