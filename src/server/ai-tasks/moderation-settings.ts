import type {
  ModerationContent,
  ModerationProvider,
  ModerationVerdict,
} from '@/core/moderation';
import { createModerationProvider } from '@/core/moderation/providers';
import {
  getModerationCredentials,
  getModerationPlan,
  validateModerationSettings,
  type ModerationPlan,
  type ModerationProviderId,
} from '@/config/moderation';
import { reviewInput } from '@/modules/moderation/service';
import { getUuid } from '@/lib/hash';

function providerFor(
  values: Record<string, string>,
  provider: ModerationProviderId
) {
  const credentials = getModerationCredentials(values, provider);
  return credentials
    ? createModerationProvider(provider, credentials)
    : undefined;
}

// Keep malformed responses from one leg of a split review from replacing
// verdicts belonging to the other leg.
async function reviewSubset(
  provider: ModerationProvider,
  content: ModerationContent,
  context: Parameters<ModerationProvider['review']>[1]
): Promise<readonly ModerationVerdict[]> {
  const size = content.texts.length + content.images.length;
  if (!size) return [];
  try {
    const verdicts = await provider.review(content, context);
    if (Array.isArray(verdicts) && verdicts.length === size) return verdicts;
  } catch {
    // The other provider may still return a definitive block.
  }
  return Array.from({ length: size }, () => 'unavailable');
}

export function moderationForPlan(
  values: Record<string, string>,
  plan: ModerationPlan
): ModerationProvider | undefined {
  const primary = providerFor(values, plan.primary);
  if (plan.primary !== 'waffo' || !primary) return primary;
  const secondary = providerFor(values, plan.secondary);
  if (!secondary) return undefined;

  return {
    timeoutMs: secondary.timeoutMs,
    async review(content, context) {
      if (context.phase === 'output') return secondary.review(content, context);
      const [texts, images] = await Promise.all([
        reviewSubset(primary, { texts: content.texts, images: [] }, context),
        reviewSubset(secondary, { texts: [], images: content.images }, context),
      ]);
      return [...texts, ...images];
    },
  };
}

// 280 x 280 monochrome PNG. This meets SeeAPI's minimum input dimensions.
const testImage =
  'iVBORw0KGgoAAAANSUhEUgAAARgAAAEYAQAAAACv9dQhAAAAIElEQVR42u3BMQEAAADCoPVP7W8GoAAAAAAAAAAAAIA3J2AAAdzYCbkAAAAASUVORK5CYII=';

export async function testModerationSettings(
  values: Record<string, string>
): Promise<{
  success: boolean;
  message: string;
  details?: Record<string, string>;
}> {
  const error = validateModerationSettings({
    ...values,
    moderation_enabled: 'true',
  });
  const plan = getModerationPlan(values);
  if (error || !plan)
    return {
      success: false,
      message: error ?? 'Select a moderation provider.',
    };

  const checks = [
    ...(plan.primary === 'waffo'
      ? [{ provider: 'waffo', modality: 'text' } as const]
      : []),
    {
      provider: plan.primary === 'waffo' ? plan.secondary : plan.primary,
      modality: 'text',
    },
    {
      provider: plan.primary === 'waffo' ? plan.secondary : plan.primary,
      modality: 'image',
    },
  ] as const;

  const results = await Promise.all(
    checks.map(async ({ provider, modality }) => {
      const adapter = providerFor(values, provider);
      const content: ModerationContent =
        modality === 'text'
          ? { texts: ['A blue ceramic cup on a kitchen table.'], images: [] }
          : {
              texts: [],
              images: [
                {
                  mimeType: 'image/png',
                  bytes: Buffer.from(testImage, 'base64'),
                },
              ],
            };
      const verdict =
        adapter && (await reviewInput(adapter, content, getUuid()));
      return [
        `${provider}_${modality}`,
        verdict?.decision === 'allow' ? 'Passed' : 'Failed',
      ] as const;
    })
  );
  const success = results.every(([, result]) => result === 'Passed');
  return {
    success,
    message: success
      ? 'Moderation connection tests passed.'
      : 'One or more moderation connection tests failed.',
    details: Object.fromEntries(results),
  };
}
