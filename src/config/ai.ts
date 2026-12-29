import { productImageModels, productImageTools } from '@/product/ai';

import { createImageTools } from '@/lib/ai-tools';

export type { ImageMode, ImageTool } from '@/lib/ai-tools';
export const imageTools = createImageTools(
  productImageTools,
  productImageModels
);
