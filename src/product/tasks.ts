import type { defineTaskType } from '@/config/tasks';

// The shared registry validates every definition and supplies defaults.
export const productTasks: readonly Parameters<typeof defineTaskType>[0][] = [];
