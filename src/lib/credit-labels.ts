import { tDynamic } from '@/core/i18n/dynamic';
import { imageTools } from '@/config/ai-tools';
import { localizeBilingualText } from '@/lib/activity-admin';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';

const mediaLabels = {
  image: m['admin.credits.media_image'],
  video: m['admin.credits.media_video'],
  audio: m['admin.credits.media_audio'],
  text: m['admin.credits.media_text'],
};

export type CreditMediaType = keyof typeof mediaLabels;

type AiToolFeature = {
  kind: 'ai_tool';
  toolId?: string;
  mode?: string;
  mediaType?: CreditMediaType;
};

type OrderFeature = {
  kind: 'order';
  productName?: string | null;
  planName?: string | null;
};

export type UserCreditFeature =
  | { kind: 'campaign'; title: string }
  | AiToolFeature
  | OrderFeature
  | { kind: 'system' };

export type CreditFeature =
  | { kind: 'campaign'; title: string }
  | (AiToolFeature & {
      model?: string;
      ratio?: string;
      taskId?: string;
      taskStatus?: string;
    })
  | (OrderFeature & { orderNo: string })
  | { kind: 'system'; detail?: string };

const sceneLabels = {
  daily_checkin: m['rewards.daily'],
  campaign_reward: m['rewards.once'],
  ai_task: m['admin.credits.scene_ai_task'],
  payment: m['admin.credits.scene_payment'],
  subscription: m['admin.credits.scene_subscription'],
  renewal: m['admin.credits.scene_renewal'],
  gift: m['admin.credits.scene_gift'],
  reward: m['admin.credits.scene_reward'],
  refund: m['admin.credits.scene_refund'],
  admin_deduct: m['admin.credits.scene_admin_deduct'],
};

export const creditScenes = Object.keys(sceneLabels);

export function creditSceneLabel(scene?: string | null): string {
  if (!scene) return '—';
  return Object.hasOwn(sceneLabels, scene)
    ? sceneLabels[scene as keyof typeof sceneLabels]()
    : scene;
}

export function creditToolLabel({ toolId, mediaType }: AiToolFeature): string {
  if (toolId) {
    const tool = imageTools.byId.get(toolId);
    if (tool) {
      const key = `admin.aiTools.tool.${tool.key}`;
      const label = tDynamic(key);
      if (label && label !== key) return label;
    }
    return toolId;
  }
  return mediaType && Object.hasOwn(mediaLabels, mediaType)
    ? mediaLabels[mediaType]()
    : creditSceneLabel('ai_task');
}

export function creditModeLabel(mode: string): string {
  if (mode === 'professional') return m['admin.credits.mode_professional']();
  if (mode === 'smart') return m['admin.credits.mode_smart']();
  return mode;
}

export function creditTypeLabel(type: string): string {
  if (type === 'grant') return m['admin.credits.tab_grant']();
  if (type === 'consume') return m['admin.credits.tab_consume']();
  return type;
}

export function creditDescriptionLabel(
  scene: string | null | undefined,
  description: string | null | undefined
) {
  return scene === 'daily_checkin' || scene === 'campaign_reward'
    ? localizeBilingualText(description, getLocale())
    : (description ?? '');
}

export function creditFeatureLabel(
  feature?: CreditFeature | UserCreditFeature | null
): string {
  switch (feature?.kind) {
    case 'campaign':
      return localizeBilingualText(feature.title, getLocale());
    case 'ai_tool': {
      const tool = creditToolLabel(feature);
      return feature.mode ? `${tool} · ${creditModeLabel(feature.mode)}` : tool;
    }
    case 'order':
      return [
        ...new Set([feature.productName, feature.planName].filter(Boolean)),
      ].join(' · ');
    case 'system':
      return 'detail' in feature ? (feature.detail ?? '') : '';
    default:
      return '';
  }
}
