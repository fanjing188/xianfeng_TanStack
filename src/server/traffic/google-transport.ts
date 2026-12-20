import { z } from 'zod';

import { googleSiteOrigin } from './google-site';

export const scopes = {
  gsc: 'https://www.googleapis.com/auth/webmasters.readonly',
  ga4: 'https://www.googleapis.com/auth/analytics.readonly',
};
type Provider = keyof typeof scopes;
const tokenUrl = 'https://oauth2.googleapis.com/token';
const revokeUrl = 'https://oauth2.googleapis.com/revoke';
const formHeaders = { 'Content-Type': 'application/x-www-form-urlencoded' };
export const secretToken = z.string().regex(/^[\x21-\x7e]{1,4096}$/);
const authorizationError = z.object({
  error: z.enum([
    'invalid_grant',
    'invalid_client',
    'unauthorized_client',
    'invalid_scope',
  ]),
});

/** Only classify explicit OAuth token-endpoint rejections, never transient HTTP failures. */
export async function googleOAuthError(response: Response) {
  if (response.status !== 400) return undefined;
  const decoded = authorizationError.safeParse(
    await response.json().catch(() => undefined)
  );
  return decoded.success ? decoded.data.error : undefined;
}

const oauthTokens = z.object({
  access_token: secretToken,
  refresh_token: secretToken,
  refresh_token_expires_in: z
    .number()
    .int()
    .positive()
    .max(315_576_000)
    .optional(),
  token_type: z.string().regex(/^bearer$/i),
  scope: z.string(),
});
const ga4HostEvidence = z.object({
  error: z.never().optional(),
  dimensionHeaders: z.tuple([z.object({ name: z.literal('hostName') })]),
  rows: z
    .array(
      z.object({
        dimensionValues: z.tuple([z.object({ value: z.string() })]),
      })
    )
    .max(1)
    .default([]),
});

function post(
  url: string,
  body: URLSearchParams | string,
  headers: HeadersInit
) {
  return fetch(url, {
    method: 'POST',
    body,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  });
}

export async function revokeGoogleToken(refreshToken: string) {
  const response = await post(
    revokeUrl,
    new URLSearchParams({ token: refreshToken }),
    formHeaders
  ).catch(() => undefined);
  await response?.body?.cancel().catch(() => undefined);
  if (!response?.ok) throw new Error('local_disconnect_revocation_unconfirmed');
}

export async function redeemGoogleCode(
  provider: Provider,
  {
    clientId,
    clientSecret,
    property,
  }: { clientId: string; clientSecret: string; property: string },
  code: string,
  { verifier, redirectUri }: { verifier: string; redirectUri: string }
) {
  const tokens = await post(
    tokenUrl,
    new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
    formHeaders
  )
    .then(async (response) =>
      response.ok ? oauthTokens.parse(await response.json()) : undefined
    )
    .catch(() => undefined);
  if (!tokens || tokens.scope !== scopes[provider])
    throw new Error('authorization_failed');
  await verifyProperty(provider, property, tokens.access_token);
  return {
    refreshToken: tokens.refresh_token,
    expiresAt:
      tokens.refresh_token_expires_in === undefined
        ? undefined
        : Date.now() + tokens.refresh_token_expires_in * 1000,
  };
}

async function verifyProperty(
  provider: Provider,
  property: string,
  accessToken: string
) {
  const url =
    provider === 'gsc'
      ? `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`
      : `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`;
  const siteHost = new URL(googleSiteOrigin()).hostname;
  const yesterday = new Date(Date.now() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const body =
    provider === 'gsc'
      ? { startDate: yesterday, endDate: yesterday, rowLimit: 1 }
      : {
          dateRanges: [{ startDate: '30daysAgo', endDate: 'yesterday' }],
          dimensions: [{ name: 'hostName' }],
          metrics: [{ name: 'sessions' }],
          dimensionFilter: {
            filter: {
              fieldName: 'hostName',
              stringFilter: {
                matchType: 'EXACT',
                value: siteHost,
                caseSensitive: true,
              },
            },
          },
          limit: '1',
        };
  const response = await post(url, JSON.stringify(body), {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  }).catch(() => undefined);
  if (provider === 'gsc' || !response?.ok) {
    await response?.body?.cancel().catch(() => undefined);
    if (!response?.ok) throw new Error('property_unavailable');
    return;
  }
  const evidence = await response.json().catch(() => undefined);
  const parsed = ga4HostEvidence.safeParse(evidence);
  if (
    !parsed.success ||
    parsed.data.rows.some(
      ({ dimensionValues: [host] }) => host.value !== siteHost
    )
  )
    throw new Error('property_unavailable');
}
