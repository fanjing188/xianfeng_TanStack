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
