import assert from 'node:assert/strict';
import test from 'node:test';

import { gaReport } from '../src/server/traffic/ga-report';

test('GA4 projects only known session labels and public landing paths', async () => {
  const request = async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'fixture', token_type: 'Bearer' });
    }
    assert.equal(
      url,
      'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport'
    );
    const body = JSON.parse(String(init.body));
    const { dimensions: dimensionHeaders, metrics: metricHeaders } = body;
    assert.deepEqual(
      dimensionHeaders.map(({ name }: { name: string }) => name),
      ['sessionSource', 'sessionMedium', 'landingPage']
    );
    assert.deepEqual(body.dateRanges, [
      { startDate: '7daysAgo', endDate: 'yesterday' },
    ]);
    const row = (values: string[], sessions: string) => ({
      dimensionValues: values.map((value) => ({ value })),
      metricValues: [{ value: sessions }],
    });
    return Response.json({
      dimensionHeaders,
      metricHeaders,
      rows: [
        row(['google', 'organic', '/pricing'], '4'),
        row(['fixture@example.test', 'referral', '/pricing'], '2'),
        row(['google', 'organic', '/pricing?email=private'], '1'),
      ],
    });
  };
  const grant = {
    status: 'ok' as const,
    property: '123',
    clientId: 'fixture-client',
    clientSecret: 'fixture-secret',
    refreshToken: 'fixture-refresh',
  };
  assert.deepEqual(await gaReport('7d', '/pricing', grant, request), {
    range: '7d',
    group: '/pricing',
    status: 'ready',
    sessions: {
      status: 'partial',
      rows: [
        {
          landing: '/pricing',
          source: 'google',
          medium: 'organic',
          sessions: 4,
        },
      ],
    },
  });
  assert.deepEqual(await gaReport('7d', '/private', grant, request), {
    range: '7d',
    status: 'invalid_group',
  });
});
