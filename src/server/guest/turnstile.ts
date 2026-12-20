import { envConfigs } from '@/config';

export function hasTurnstileSecret() {
  return !!process.env.TURNSTILE_SECRET_KEY?.trim();
}

export async function verifyTurnstile(
  token: string | undefined,
  action: 'guest_trial' | 'reward_claim'
) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!token || token.length > 2048 || !secret) return false;
  try {
    const response = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: new URLSearchParams({ secret, response: token }),
        signal: AbortSignal.timeout(5000),
      }
    );
    const data = await response.json();
    return (
      response.ok &&
      data.success === true &&
      data.hostname === new URL(envConfigs.app_url).hostname &&
      data.action === action
    );
  } catch {
    return false;
  }
}
