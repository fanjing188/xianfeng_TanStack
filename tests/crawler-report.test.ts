import assert from 'node:assert/strict';
import test from 'node:test';

import {
  matrix,
  pageInventory,
  unmappedPaths,
} from '../src/lib/crawler-report';
import { trafficPages } from '../src/product/traffic';

test('priority pages are sourced from the public inventory exactly once', () => {
  const pages = pageInventory();
  assert.equal(new Set(pages.map(({ path }) => path)).size, pages.length);
  assert.equal(pages.filter((page) => page.path === '/').length, 1);
  assert.equal(
    pages.filter((page) => page.section === 'priority').length,
    new Set(trafficPages).size - 1
  );
  assert.deepEqual(
    pages
      .filter((page) => page.section === 'commercial')
      .map((page) => page.path),
    ['/pricing']
  );
});

test('unmapped pages are named in historical coverage without invented per-page counts', () => {
  assert.deepEqual(unmappedPaths, ['/privacy-policy', '/terms-of-service']);
});

test('matrix filters preserve empty priority rows and count requests, not families', () => {
  const google = {
    pathGroup: '/blog',
    botFamily: 'googlebot',
    trafficClass: 'bot_search' as const,
    lastHour: '2026-12-19T06:00:00.000Z',
    requests: 2,
    status2xx: 0,
    status3xx: 0,
    status4xx: 1,
    status5xx: 0,
  };
  const rows = [
    google,
    {
      ...google,
      trafficClass: 'bot_ai' as const,
      botFamily: 'gptbot',
      requests: 1,
      status4xx: 0,
      status5xx: 1,
    },
    { ...google, pathGroup: '/robots.txt' },
  ];
  const all = matrix(rows);
  assert.equal(all.length, new Set(trafficPages).size - 1);
  assert.equal(all[0]?.path, '/blog');
  assert.equal(all[0]?.requests, 3);
  assert.equal(all[0]?.status3xx, 0);
  assert.equal(all[0]?.errors, 2);
  assert.equal(matrix(rows, 'googlebot')[0]?.requests, 2);
  assert.equal(
    matrix(rows, 'googlebot').find((row) => row.path === '/')?.requests,
    0
  );
  assert.deepEqual(
    matrix(rows, undefined, 'blog').map((row) => row.path),
    ['/blog']
  );
});
