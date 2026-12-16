import { createImageTools } from '@/lib/ai-tools';

// Product-owned registrations and fallback models. Empty sites expose no model fields.
export const imageTools = createImageTools([], {});
