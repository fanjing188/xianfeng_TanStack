export function readUserListParams(params: URLSearchParams) {
  const page = Number.parseInt(params.get('page') || '1');
  const pageSize = Number.parseInt(params.get('pageSize') || '20');
  const limit = Math.min(
    100,
    Math.max(1, Number.isNaN(pageSize) ? 20 : pageSize)
  );
  const offset = Math.min(
    Number.MAX_SAFE_INTEGER,
    Math.max(0, (Number.isNaN(page) ? 1 : page) - 1) * limit
  );
  return { limit, offset, search: params.get('search')?.slice(0, 256) ?? null };
}
