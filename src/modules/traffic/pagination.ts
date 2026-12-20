export function boundedInteger(
  value: number | undefined,
  fallback: number,
  max: number
) {
  return value !== undefined && Number.isFinite(value)
    ? Math.min(max, Math.max(1, Math.floor(value)))
    : fallback;
}
