import {
  MODERATION_IMAGE_TYPES,
  type ModerationContent,
  type ModerationDecision,
  type ModerationProvider,
} from '@/core/moderation';

const MIB = 1024 * 1024;
const REVIEW_TIMEOUT_MS = 5000;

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
  content: ModerationContent
): Promise<ModerationDecision> {
  // Isolate the reviewed snapshot from SDKs that mutate input buffers.
  const copy = snapshotContent(content);
  if (!copy) return 'unavailable';
  const itemCount = copy.texts.length + copy.images.length;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
        controller.abort();
      }, REVIEW_TIMEOUT_MS);
    });

    const decisions = await Promise.race([
      provider.review(copy, { phase, signal: controller.signal }),
      timeout,
    ]);
    if (!Array.isArray(decisions) || decisions.length !== itemCount) {
      return 'unavailable';
    }
    if (decisions.includes('block')) return 'block';
    // Array.from also checks missing entries in a sparse response.
    return Array.from(decisions).every((decision) => decision === 'allow')
      ? 'allow'
      : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}

export function reviewInput(
  provider: ModerationProvider,
  content: ModerationContent
) {
  return review(provider, 'input', content);
}

export async function reviewOutput(
  provider: ModerationProvider,
  content: ModerationContent
) {
  const decision = await review(provider, 'output', content);
  return decision === 'unavailable'
    ? review(provider, 'output', content)
    : decision;
}
