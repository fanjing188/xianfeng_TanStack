import { APIMartProvider } from '@/core/ai/apimart';
import { KieProvider } from '@/core/ai/kie';
import { getConfig, isMaskedConfigValue } from '@/modules/config/service';

export async function getImageGenerationProvider(provider: 'apimart' | 'kie') {
  if (provider !== 'apimart' && provider !== 'kie') {
    throw new Error('Unsupported image generation provider');
  }
  const key = `${provider}_api_key`;
  const apiKey = (await getConfig(key))?.trim();
  if (!apiKey || isMaskedConfigValue(apiKey))
    throw new Error(`Missing config: ${key}`);

  return provider === 'apimart'
    ? new APIMartProvider({ apiKey })
    : new KieProvider({ apiKey });
}
