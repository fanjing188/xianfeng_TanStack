import type { ComponentProps } from 'react';

import { m } from '@/paraglide/messages.js';
import { ImageUploader } from '@/components/image-uploader';

export function AdminImageUploader(
  props: ComponentProps<typeof ImageUploader>
) {
  return (
    <ImageUploader
      {...props}
      labels={{
        failed: m['admin.upload.failed'](),
        only_image: m['admin.upload.only_image'](),
        size_limit: m['admin.upload.size_limit'],
        invalid_image: m['admin.upload.invalid_image'],
        first_images: m['admin.upload.first_images'],
        drop: m['admin.upload.drop'](),
        preview: m['admin.upload.preview'](),
        replace: m['admin.upload.replace'](),
        uploading: m['admin.upload.uploading'](),
        remove: m['admin.upload.remove'](),
        upload: m['admin.upload.upload'](),
        limit: m['admin.upload.limit'],
      }}
    />
  );
}
