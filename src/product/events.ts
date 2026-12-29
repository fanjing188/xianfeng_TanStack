import type { EventDefinition } from '@/config/events';

// Only non-sensitive browser actions may opt into client reporting.
// Built-in event definitions take precedence.
export const productEvents = {} satisfies Record<string, EventDefinition>;
