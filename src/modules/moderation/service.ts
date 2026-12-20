import {
  MODERATION_IMAGE_TYPES,
  type ModerationContent,
  type ModerationDecision,
  type ModerationProvider,
  type ModerationVerdict,
} from '@/core/moderation';

const MIB = 1024 * 1024;
const REVIEW_TIMEOUT_MS = 5000;

export type ModerationReview = {
  decision: ModerationDecision;
  requestIds?: string[];
  blockedPart?: 'text' | 'image' | 'both';
  pending?: boolean;
  unsupported?: boolean;
};

/** The product must decode and validate images as static before constructing this input. */
export function snapshotContent(
  content: ModerationContent | undefined
): ModerationContent | undefined {
  if (!content) return undefined;
  const { texts, images } = content;
  if (
    !Array.isArray(texts) ||
    !Array.isArray(images) ||
    texts.length > 10 ||
    images.length > 10 ||
    [...texts].some((text) => typeof text !== 'string') ||
    [...images].some((image) => !(image?.bytes instanceof Uint8Array)) ||
    texts.reduce((total, text) => total + text.length, 0) > 32_768 ||
    images.reduce((total, image) => total + image.bytes.byteLength, 0) >
      20 * MIB ||
    images.some(
      ({ mimeType, bytes }) =>
        !MODERATION_IMAGE_TYPES.includes(mimeType) ||
        !bytes.byteLength ||
        bytes.byteLength > 10 * MIB
    ) ||
    (!images.length && !texts.some((text) => text.trim()))
  ) {
    return undefined;
  }

  return {
    texts: [...texts],
    images: images.map(({ mimeType, bytes }) => ({
      mimeType,
      bytes: new Uint8Array(bytes),
    })),
  };
}

async function review(
  provider: ModerationProvider,
  phase: 'input' | 'output',
  content: ModerationContent,
  requestKey?: string,
  onDispatch?: () => void
): Promise<ModerationReview> {
  // Isolate the reviewed snapshot from SDKs that mutate input buffers.
  const copy = snapshotContent({
    ...content,
    texts: content.texts.filter((text) => text.trim()),
  });
  if (!copy) return { decision: 'unavailable' };
  const itemCount = copy.texts.length + copy.images.length;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
        controller.abort();
      }, provider.timeoutMs ?? REVIEW_TIMEOUT_MS);
    });

    onDispatch?.();
    const decisions = await Promise.race([
      provider.review(copy, { phase, signal: controller.signal, requestKey }),
      timeout,
    ]);
    if (!Array.isArray(decisions) || decisions.length !== itemCount) {
      return { decision: 'unavailable' };
    }
    const verdicts = Array.from(
      decisions,
      (value: ModerationVerdict | undefined) =>
        typeof value === 'string' ? { decision: value } : value
    );
    const requestIds = verdicts.flatMap((verdict) =>
      typeof verdict?.requestId === 'string' && verdict.requestId.length <= 255
        ? [verdict.requestId]
        : []
    );
    const pending = verdicts.some((verdict) => verdict?.pending === true);
    const unsupported = verdicts.some(
      (verdict) => verdict?.unsupported === true
    );
    const decision = verdicts.some((verdict) => verdict?.decision === 'block')
      ? 'block'
      : !pending &&
          !unsupported &&
          verdicts.every((verdict) => verdict?.decision === 'allow')
        ? 'allow'
        : 'unavailable';
    if (decision === 'block') {
      const text = verdicts
        .slice(0, copy.texts.length)
        .some((v) => v?.decision === 'block');
      const image = verdicts
        .slice(copy.texts.length)
        .some((v) => v?.decision === 'block');
      return {
        decision,
        requestIds,
        pending,
        unsupported,
        blockedPart: text ? (image ? 'both' : 'text') : 'image',
      };
    }
    return { decision, requestIds, pending, unsupported };
  } catch {
    return { decision: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

export function reviewInput(
  provider: ModerationProvider,
  content: ModerationContent,
  requestKey?: string,
  onDispatch?: () => void
) {
  return review(provider, 'input', content, requestKey, onDispatch);
}

export async function reviewOutput(
  provider: ModerationProvider,
  content: ModerationContent,
  requestKey?: string
) {
  const result = await review(provider, 'output', content, requestKey);
  return result.decision === 'unavailable' &&
    !result.pending &&
    !result.unsupported
    ? review(provider, 'output', content, requestKey)
    : result;
}
