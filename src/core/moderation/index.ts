export const MODERATION_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type ModerationImageType = (typeof MODERATION_IMAGE_TYPES)[number];
export type ModerationImage = Readonly<{
  mimeType: ModerationImageType;
  bytes: Uint8Array;
}>;

export type ModerationContent = Readonly<{
  texts: readonly string[];
  images: readonly ModerationImage[];
}>;

export type ModerationDecision = 'allow' | 'block' | 'unavailable';

export type ModerationVerdict =
  | ModerationDecision
  | {
      decision: ModerationDecision;
      requestId?: string;
      pending?: boolean;
      unsupported?: boolean;
    };

export interface ModerationProvider {
  readonly timeoutMs?: number;
  /** Return one decision per item, in text-then-image order. */
  review(
    content: ModerationContent,
    context: {
      phase: 'input' | 'output';
      signal: AbortSignal;
      requestKey?: string;
    }
  ): Promise<readonly ModerationVerdict[]>;
}
