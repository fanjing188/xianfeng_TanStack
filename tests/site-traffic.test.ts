import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sitePathAccess } from '../src/product/access';
import { resolveCapabilities } from '../src/product/capabilities';

test('traffic is opt-in and independent of the legacy homepage', () => {
  for (const preset of ['light', 'server', 'saas', 'legacy']) {
    const flags = resolveCapabilities({ preset });
    assert.equal(flags.trafficAnalytics, false);
    assert.equal(sitePathAccess('/api/analytics/collect', flags), 'api');
  }
  const enabled = resolveCapabilities({
    preset: 'legacy',
    overrides: { trafficAnalytics: true },
  });
  assert.equal(enabled.legacy, true);
  assert.equal(sitePathAccess('/api/analytics/collect', enabled), 'allowed');
});

test('Google sync requires its own opt-in and leaves first-party traffic available', () => {
  const paths = [
    '/api/traffic-google',
    '/api/traffic-google/callback',
    '/api/admin/analytics/traffic/google/search',
    '/zh/api/admin/analytics/traffic/google/ga4',
    '/api/TRAFFIC-GOOGLE/callback',
    '/api/admin/analytics/traffic/%67oogle/history',
  ];
  for (const preset of ['legacy', 'saas']) {
    const firstParty = resolveCapabilities({
      preset,
      overrides: { trafficAnalytics: true },
    });
    const google = resolveCapabilities({
      preset,
      overrides: { trafficAnalytics: true, googleTrafficSync: true },
    });
    assert.equal(firstParty.googleTrafficSync, false);
    assert.equal(
      sitePathAccess('/api/admin/analytics/traffic/overview', firstParty),
      'allowed'
    );
    for (const path of paths) {
      assert.equal(sitePathAccess(path, firstParty), 'api');
      assert.equal(sitePathAccess(path, google), 'allowed');
    }
  }
  assert.throws(
    () =>
      resolveCapabilities({
        preset: 'saas',
        overrides: { googleTrafficSync: true },
      }),
    /googleTrafficSync requires trafficAnalytics/
  );
});
