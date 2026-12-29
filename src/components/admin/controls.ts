// Single-line admin controls share the default Button, Input and SelectTrigger height.
// Multiline editors, table actions and navigation keep their own dimensions.
export const adminSelect =
  'border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 h-8 min-w-0 max-w-full rounded-lg border px-2 text-sm focus-visible:ring-3 focus-visible:outline-none disabled:opacity-50';
export const adminSelectField = `${adminSelect} block w-full`;

export const adminPage = 'min-w-0 space-y-4 p-3 sm:space-y-6 sm:p-6';

// The table can be narrow even on desktop (e.g. an open sidebar or a detail panel).
export const adminFilterPair =
  'grid min-w-0 grid-cols-2 items-center gap-2 @min-[42rem]/filters:flex';
export const adminFilterWidth =
  'w-full min-w-0 max-w-full @min-[42rem]/filters:w-32';
