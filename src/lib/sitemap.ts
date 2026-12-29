export interface PageRecord {
  url: string;
  version: string;
  modified?: string;
  translations?: { locale: string; url: string }[];
}
const xml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
const ns = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const open =
  declaration +
  '<urlset xmlns="' +
  ns +
  '" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';

export function publicPage(url: string, origin: string) {
  const parsed = new URL(url);
  const decoded = decodeURIComponent(parsed.pathname);
  if (/[\u0000-\u001F\u007f\\?#]/.test(decoded))
    throw Error('invalid_public_url');
  if (
    parsed.origin !== origin ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password ||
    parsed.href !== url ||
    url.length > 2048 ||
    /%(?:2f|5c|2e|25)|[\\\s]/i.test(url) ||
    /^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:admin|settings|api|dev|auth-callback|verify-email|sign-in|reset-password)(?:\/|$)/i.test(
      decoded
    )
  )
    throw Error('invalid_public_url');
  return parsed;
}
function urlXml(p: PageRecord, origin: string) {
  publicPage(p.url, origin);
  const alternates = (p.translations || []).map((a) => {
    publicPage(a.url, origin);
    return (
      '<xhtml:link rel="alternate" hreflang="' +
      xml(a.locale) +
      '" href="' +
      xml(a.url) +
      '"/>'
    );
  });
  return [
    '<url><loc>' + xml(p.url) + '</loc>',
    ...alternates,
    p.modified ? '<lastmod>' + xml(p.modified) + '</lastmod>' : '',
    '</url>\n',
  ].join('');
}

// Bound individual XML responses even for a large set of translated pages.
export function renderSitemap(
  entries: PageRecord[],
  origin: string,
  part = 0,
  limit = 10000
) {
  const encoder = new TextEncoder();
  let page = 1,
    count = 0,
    bytes = 0,
    body = '';
  for (const item of entries) {
    const row = urlXml(item, origin);
    const size = encoder.encode(row).length;
    if (count >= limit || bytes + size > 8_000_000) {
      page++;
      count = 0;
      bytes = 0;
      if (!part) body = '';
    }
    if (page === (part || 1)) body += row;
    count++;
    bytes += size;
  }
  if (!entries.length) throw Error('empty_catalog');
  if (part > page || (part && page === 1)) return null;
  if (page === 1 || part) return open + body + '</urlset>\n';
  return (
    declaration +
    '<sitemapindex xmlns="' +
    ns +
    '">\n' +
    Array.from(
      { length: page },
      (_, i) =>
        '<sitemap><loc>' +
        xml(origin + '/sitemap.xml?part=' + (i + 1)) +
        '</loc></sitemap>\n'
    ).join('') +
    '</sitemapindex>\n'
  );
}
export function unavailableDiscovery() {
  return new Response('Temporarily unavailable', {
    status: 503,
    headers: { 'Cache-Control': 'no-store', 'Retry-After': '180' },
  });
}
