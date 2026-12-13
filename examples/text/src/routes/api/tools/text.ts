import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { respData } from '@/lib/resp';
import {
  readToolJson,
  toolError,
  toolRateLimit,
} from '@/components/tools/tool-api.server';

const MAX_TEXT_LENGTH = 20_000;
const textSchema = z
  .object({ text: z.string().min(1).max(MAX_TEXT_LENGTH) })
  .strict();
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const words = new Intl.Segmenter('en', { granularity: 'word' });

export type TextStats = {
  characters: number;
  words: number;
  lines: number;
  bytes: number;
};

export async function countText(request: Request) {
  const limited = toolRateLimit(request, 500);
  if (limited) return limited;

  const parsed = textSchema.safeParse(
    await readToolJson(request, 6 * MAX_TEXT_LENGTH + 32)
  );
  if (!parsed.success) return toolError('invalid_text', 400);

  const { text } = parsed.data;
  let characters = 0;
  let wordCount = 0;
  for (const _ of graphemes.segment(text)) characters++;
  for (const { isWordLike } of words.segment(text)) {
    if (isWordLike) wordCount++;
  }
  return respData(
    {
      characters,
      words: wordCount,
      lines: text.split(/\r\n|[\r\n]/u).length,
      bytes: new TextEncoder().encode(text).byteLength,
    } satisfies TextStats,
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export const Route = createFileRoute('/api/tools/text')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) => countText(request),
    },
  },
});
