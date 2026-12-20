const codes = [
  'task_failed',
  'content_policy_violation',
  'safety_policy_violation',
  'content_filter',
  'content_filtered',
  'nsfw',
  'sensitive_content',
  'invalid_request_error',
  'rate_limit_exceeded',
  'insufficient_quota',
  'invalid_api_key',
  'invalid_parameter',
  'moderation_blocked',
  'content_policy',
  'safety_blocked',
  'prohibited_content',
  'image_safety',
] as const;

export type ProviderDiagnostics = {
  httpStatus: number;
  providerStatus: 'rejected' | 'failed' | 'cancelled' | 'unknown';
  providerCode?: string;
  reason:
    | 'content_policy'
    | 'rate_limited'
    | 'provider_auth'
    | 'provider_quota'
    | 'invalid_parameters'
    | 'provider_error'
    | 'provider_cancelled'
    | 'receipt_unknown';
};

export class ProviderRejection extends Error {
  constructor(readonly diagnostics: ProviderDiagnostics) {
    super('APIMart request failed (HTTP ' + diagnostics.httpStatus + ')');
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function providerDiagnostics(
  httpStatus: number,
  providerStatus: ProviderDiagnostics['providerStatus'],
  body: unknown
): ProviderDiagnostics {
  const root = record(body);
  const error = record(root.error);
  const rawCode = error.code ?? root.code;
  const code =
    typeof rawCode === 'string' || typeof rawCode === 'number'
      ? String(rawCode).toLowerCase()
      : '';
  const providerCode =
    codes.find((item) => item === code) ??
    (/^[1-5]\d{2}$/.test(code) ? code : undefined);
  const summary = [
    root.error,
    root.message,
    root.msg,
    root.reason,
    root.code,
    error.code,
    error.type,
    error.message,
    error.reason,
    record(error.reason).code,
    record(error.reason).message,
  ]
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.slice(0, 2048))
    .join(' ')
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  const status =
    httpStatus === 200 &&
    providerStatus === 'rejected' &&
    (typeof root.code === 'number' || typeof root.code === 'string') &&
    /^4\d{2}$/.test(String(root.code))
      ? Number(root.code)
      : httpStatus;
  function classify(): ProviderDiagnostics['reason'] {
    if (providerStatus === 'unknown') return 'receipt_unknown';
    if (status === 429 || code === 'rate_limit_exceeded') return 'rate_limited';
    if (status === 401 || code === 'invalid_api_key') return 'provider_auth';
    if (status === 402 || code === 'insufficient_quota')
      return 'provider_quota';
    const policy =
      /\b(?:safety policy violation|content policy violation|content filter(?:ed)?|safety blocked|moderation blocked|prohibited content|sensitive content|nsfw|image safety|content policy|safety (?:filter|violation)|blocked by (?:the )?(?:safety|moderation)|responsible ai policy|failed (?:the )?(?:content moderation|safety check)|violates? (?:our |the )?safety policy)\b|内容违规|违规内容|未通过.{0,6}审核|敏感内容|违反.{0,6}(?:安全|内容)政策/;
    if (
      !/\b(?:unavailable|timed out|timeout|service error)\b|审核服务异常|审核超时/.test(
        summary
      ) &&
      policy.test(summary)
    )
      return 'content_policy';
    if (providerStatus === 'cancelled') return 'provider_cancelled';
    if (status === 403) return 'provider_auth';
    if (
      status === 422 ||
      code === 'invalid_parameter' ||
      code === 'invalid_request_error'
    )
      return 'invalid_parameters';
    return 'provider_error';
  }
  return { httpStatus, providerStatus, providerCode, reason: classify() };
}
