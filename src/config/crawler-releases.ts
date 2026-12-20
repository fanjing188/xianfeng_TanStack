export type CrawlerRelease = Readonly<{
  host: string;
  path: string;
  at: string;
  kind: 'release' | 'index_request';
  revision: string;
}>;

// Record only independently confirmed deployments or indexing requests.
// A commit timestamp, build timestamp or sitemap date is not evidence of either.
export const crawlerReleases: readonly CrawlerRelease[] = Object.freeze([]);
