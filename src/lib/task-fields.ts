import { sensitiveTaskField } from '@/config/tasks';

export const taskDetailFields = [
  'durationMs',
  'httpStatus',
  'attempt',
  'count',
  'progress',
  'width',
  'height',
  'bytes',
  'size',
  'format',
  'errorCode',
  'providerCode',
  'providerStatus',
  'retryable',
  'credits',
  'review',
  'source',
  'elapsedMs',
  'reason',
  'resultCount',
] as const;
export function safeTaskFields(
  value: unknown,
  fields: readonly string[] = taskDetailFields
) {
  const safe: Record<string, number | string | boolean> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return safe;
  for (const key of fields) {
    if (sensitiveTaskField.test(key) || !Object.hasOwn(value, key)) continue;
    const v = (value as Record<string, unknown>)[key];
    if (
      (typeof v === 'number' && Number.isFinite(v)) ||
      typeof v === 'boolean' ||
      (typeof v === 'string' &&
        /^[\w.:-]{1,48}$/.test(v) &&
        !/(?:^sk[-_]|^bearer|^eyJ|[a-zA-Z0-9]{32})/i.test(v))
    )
      safe[key] = v;
  }
  return safe;
}
