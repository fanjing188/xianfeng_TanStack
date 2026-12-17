// Review public routes before enabling replay. Never derive tags from arbitrary URLs.
const pages = new Map<
  string,
  { page_type: string; tool_type?: string; event?: string }
>([
  ['/', { page_type: 'home' }],
  ['/pricing', { page_type: 'pricing', event: 'pricing_view' }],
  ['/blog', { page_type: 'blog' }],
]);

export function clarityPage(path: string) {
  return pages.get(path);
}

// Sites can allow individual static fragments after privacy review.
export function publicAnalyticsUrl(url: URL) {
  return url;
}
