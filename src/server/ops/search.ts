import { z } from 'zod';

import type { ProviderReceipt } from '@/lib/site-ops';
import { publicPage } from '@/lib/sitemap';

type GoogleGrant = {
  property: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};
type Requester = typeof fetch;
const json = { 'content-type': 'application/json; charset=utf-8' };
const seconds = 86_400_000;
function failure(status: number, code = 'submission_failed'): ProviderReceipt {
  return {
    state:
      status === 429 || status === 408 || status >= 500 ? 'retry' : 'blocked',
    status,
    code,
  };
}
export async function pushIndexNow(
  request: Requester,
  origin: string,
  key: string,
  urls: string[]
): Promise<ProviderReceipt> {
  if (!/^[A-Za-z0-9-]{8,128}$/.test(key) || !urls.length || urls.length > 10000)
    return failure(400, 'invalid_indexnow_batch');
  const keyLocation = origin + '/' + key + '.txt';
  const urlList = [...new Set(urls)];
  for (const url of urlList) publicPage(url, origin);
  const verification = await request(keyLocation, {
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  if (!verification.ok) return failure(verification.status, 'key_unavailable');
  if ((await verification.text()).replace(/^\uFEFF/, '').trim() !== key)
    return failure(403, 'wrong_key');
  const response = await request('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({
      host: new URL(origin).host,
      key,
      keyLocation,
      urlList,
    }),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  await response.body?.cancel().catch(() => {});
  const status = response.status;
  if (status === 200 || status === 202)
    return {
      state: status === 200 ? 'received' : 'pending',
      status,
      submittedAt: Date.now(),
      pages: urlList.length,
    };
  return failure(
    status,
    status === 403
      ? 'key_rejected'
      : status === 422
        ? 'domain_mismatch'
        : status === 429
          ? 'rate_limited'
          : 'indexnow_error'
  );
}
const count = z.number().nonnegative().int().optional();
const rawDate = z.string().nullable().optional();
function date(s?: string | null) {
  if (!s) return;
  const ms = s.match(/^\/Date\((\d+)(?:[+-]\d+)?\)\/$/)?.[1];
  const value = ms ? Number(ms) : Date.parse(s);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}
function shouldSubmit(
  found: boolean,
  force: boolean,
  previous?: ProviderReceipt
) {
  if (force) return true;
  if (found || previous?.state === 'unknown') return false;
  // A successful request can take time to appear in the list. Do not repeatedly submit an unknown receipt.
  return !previous?.submittedAt || Date.now() - previous.submittedAt > seconds;
}
const mapSchema = z.object({
  path: z.string(),
  lastDownloaded: rawDate,
  lastSubmitted: rawDate,
  isPending: z.boolean().optional(),
  errors: z.coerce.number().optional(),
  warnings: z.coerce.number().optional(),
  contents: z
    .array(z.object({ submitted: z.coerce.number().optional() }))
    .optional(),
});
export async function googleMap(
  request: Requester,
  origin: string,
  grant: GoogleGrant,
  force = false,
  previous?: ProviderReceipt
): Promise<ProviderReceipt> {
  if (
    ![origin + '/', 'sc-domain:' + new URL(origin).hostname].includes(
      grant.property
    )
  )
    return failure(403, 'wrong_property');
  const token = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: grant.clientId,
      client_secret: grant.clientSecret,
      refresh_token: grant.refreshToken,
    }),
  });
  if (!token.ok) return failure(token.status, 'google_token');
  const access = z
    .object({ access_token: z.string().min(1) })
    .parse(await token.json()).access_token;
  const headers = { authorization: 'Bearer ' + access };
  const path = origin + '/sitemap.xml';
  const endpoint =
    'https://www.googleapis.com/webmasters/v3/sites/' +
    encodeURIComponent(grant.property) +
    '/sitemaps';
  const list = await request(endpoint, {
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  });
  if (!list.ok) return failure(list.status, 'google_list');
  const files = z
    .object({
      sitemap: z.array(mapSchema).default([]),
      error: z.never().optional(),
    })
    .parse(await list.json()).sitemap;
  const feed = files.find((item) => item.path === path);
  if (shouldSubmit(!!feed, force, previous)) {
    const response = await request(endpoint + '/' + encodeURIComponent(path), {
      method: 'PUT',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok
      ? { state: 'submitted', submittedAt: Date.now() }
      : failure(response.status, 'google_submit');
  }
  if (!feed)
    return previous?.state === 'unknown'
      ? previous
      : { state: 'pending', submittedAt: previous?.submittedAt };
  const fetchedAt = date(feed.lastDownloaded);
  const submittedAt = date(feed.lastSubmitted);
  return {
    state: feed.errors
      ? 'failed'
      : feed.isPending || !fetchedAt
        ? 'pending'
        : 'fetched',
    fetchedAt,
    submittedAt,
    errors: feed.errors,
    warnings: feed.warnings,
    pages: feed.contents?.find((c) => c.submitted !== undefined)?.submitted,
  };
}
const bingDate = z.object({
  Date: rawDate,
  InIndex: count,
  CrawledPages: count,
  CrawlErrors: count,
  Clicks: count,
  Impressions: count,
});
function latest(data: unknown) {
  return z
    .array(bingDate)
    .parse(data)
    .filter((x) => date(x.Date))
    .sort((a, b) => date(b.Date)! - date(a.Date)!)[0];
}
class BingFailure extends Error {
  constructor(readonly receipt: ProviderReceipt) {
    super('bing_failed');
  }
}
export async function bingMap(
  request: Requester,
  origin: string,
  apiKey: string | undefined,
  force = false,
  previous?: ProviderReceipt
): Promise<ProviderReceipt> {
  const siteUrl = origin + '/',
    feedUrl = origin + '/sitemap.xml';
  async function call(method: string) {
    const url = new URL(
      'https://ssl.bing.com/webmaster/api.svc/json/' + method
    );
    if (apiKey) url.searchParams.set('apikey', apiKey);
    const write = method === 'SubmitFeed';
    if (!write && method !== 'GetUserSites')
      url.searchParams.set('siteUrl', siteUrl);
    const r = await request(url.href, {
      headers: json,
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
      ...(write
        ? { method: 'POST', body: JSON.stringify({ siteUrl, feedUrl }) }
        : {}),
    });
    const body = await r.json().catch(() => null);
    if (!r.ok || !body || body.ErrorCode || !Object.hasOwn(body, 'd')) {
      const throttled = [4, 5].includes(body?.ErrorCode);
      throw new BingFailure(
        failure(throttled ? 429 : r.status, 'bing_' + method.toLowerCase())
      );
    }
    return body.d as unknown;
  }
  try {
    const sites = z
      .array(z.object({ Url: z.string(), IsVerified: z.boolean() }))
      .parse(await call('GetUserSites'));
    if (
      !sites.some(
        (s) => s.IsVerified && (s.Url === siteUrl || s.Url === origin)
      )
    )
      return failure(403, 'bing_site_unverified');
    const feeds = z
      .array(
        z.object({
          Url: z.string(),
          Status: z.union([z.number(), z.string()]).optional(),
          Submitted: rawDate,
          LastCrawled: rawDate,
          UrlCount: count,
        })
      )
      .parse(await call('GetFeeds'));
    const feed = feeds.find((f) => f.Url === feedUrl);
    const submitted = shouldSubmit(!!feed, force, previous);
    if (!feed && !submitted && previous?.state === 'unknown') return previous;
    if (submitted) await call('SubmitFeed');
    const [crawl, traffic] = await Promise.all(
      ['GetCrawlStats', 'GetRankAndTrafficStats'].map((method) =>
        call(method)
          .then(latest)
          .catch(() => undefined)
      )
    );
    const fetchedAt = date(feed?.LastCrawled);
    return {
      state: submitted
        ? 'submitted'
        : /error|failed/i.test(String(feed?.Status))
          ? 'failed'
          : fetchedAt
            ? 'fetched'
            : 'pending',
      submittedAt: submitted
        ? Date.now()
        : (date(feed?.Submitted) ?? previous?.submittedAt),
      fetchedAt,
      pages: feed?.UrlCount,
      indexed: crawl?.InIndex,
      crawled: crawl?.CrawledPages,
      errors: crawl?.CrawlErrors,
      observedAt: date(crawl?.Date),
      clicks: traffic?.Clicks,
      impressions: traffic?.Impressions,
    };
  } catch (error) {
    if (error instanceof BingFailure) return error.receipt;
    // A thrown transport error may contain the authenticated URL.
    return { state: 'retry', code: 'bing_unavailable' };
  }
}
