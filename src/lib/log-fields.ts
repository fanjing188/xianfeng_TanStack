export function safeLogId(value?: string | null) {
  return value && /^[a-zA-Z0-9_.:-]{1,191}$/.test(value) ? value : null;
}
