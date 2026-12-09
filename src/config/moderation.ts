export const MODERATION_PROVIDER_IDS = [
  'openai',
  'apimart',
  'seeapi',
  'waffo',
] as const;
export type ModerationProviderId = (typeof MODERATION_PROVIDER_IDS)[number];
export type FullModerationProviderId = Exclude<ModerationProviderId, 'waffo'>;

export type ModerationPlan =
  | { primary: FullModerationProviderId }
  | { primary: 'waffo'; secondary: FullModerationProviderId };

export type ModerationCredentials = {
  apiKey?: string;
  merchantId?: string;
  privateKey?: string;
};

export const MODERATION_SETTINGS_ERRORS = {
  provider: 'Select a moderation provider.',
  secondary: 'Select a provider for images and generated outputs.',
  credentials: 'Configure credentials for the selected moderation providers.',
};

export function isFullModerationProvider(
  value: unknown
): value is FullModerationProviderId {
  return value === 'openai' || value === 'apimart' || value === 'seeapi';
}

export function getModerationPlan(
  values: Record<string, string>
): ModerationPlan | undefined {
  const primary = values.moderation_provider;
  if (isFullModerationProvider(primary)) return { primary };
  const secondary = values.moderation_secondary_provider;
  if (primary === 'waffo' && isFullModerationProvider(secondary)) {
    return { primary, secondary };
  }
}

export function getModerationCredentials(
  values: Record<string, string>,
  provider: ModerationProviderId
): ModerationCredentials | undefined {
  if (provider === 'waffo') {
    const prefix =
      values.moderation_waffo_reuse_payment === 'true'
        ? 'waffo'
        : 'moderation_waffo';
    const merchantId = values[`${prefix}_merchant_id`]?.trim();
    const privateKey = values[`${prefix}_private_key`]?.trim();
    return merchantId && privateKey ? { merchantId, privateKey } : undefined;
  }

  const apiKey = values[`moderation_${provider}_api_key`]?.trim();
  return apiKey ? { apiKey } : undefined;
}

export function validateModerationSettings(
  values: Record<string, string>
): string | undefined {
  if (values.moderation_enabled !== 'true') return;
  const plan = getModerationPlan(values);
  if (!plan) {
    return values.moderation_provider === 'waffo'
      ? MODERATION_SETTINGS_ERRORS.secondary
      : MODERATION_SETTINGS_ERRORS.provider;
  }

  if (
    !getModerationCredentials(values, plan.primary) ||
    (plan.primary === 'waffo' &&
      !getModerationCredentials(values, plan.secondary))
  ) {
    return MODERATION_SETTINGS_ERRORS.credentials;
  }
}
