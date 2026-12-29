export function getSocialProviders(configs: Record<string, string>) {
  const providers: Record<string, { clientId: string; clientSecret: string }> =
    {};
  for (const name of ['google', 'github']) {
    if (configs[name + '_auth_enabled'] !== 'true') continue;
    const clientId = configs[name + '_client_id']?.trim();
    const clientSecret = configs[name + '_client_secret']?.trim();
    if (clientId && clientSecret) providers[name] = { clientId, clientSecret };
  }

  return providers;
}

export function authChannels(configs: Record<string, string>) {
  const socialProviders = getSocialProviders(configs);
  const oneTapEnabled =
    !!socialProviders.google && configs.google_one_tap_enabled === 'true';
  const emailEnabled = configs.email_auth_enabled !== 'false';
  const keys =
    configs.email_provider === 'cloudflare'
      ? [
          'cloudflare_email_api_token',
          'cloudflare_email_account_id',
          'cloudflare_email_sender_email',
        ]
      : ['resend_api_key', 'resend_sender_email'];
  const passwordResetEnabled =
    emailEnabled && keys.every((key) => !!configs[key]?.trim());
  const verificationEnabled =
    passwordResetEnabled && configs.email_verification_enabled === 'true';
  return {
    socialProviders,
    oneTapEnabled,
    emailEnabled,
    passwordResetEnabled,
    verificationEnabled,
  };
}
