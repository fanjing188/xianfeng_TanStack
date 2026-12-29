import { createFileRoute } from '@tanstack/react-router';

import { getAuth } from '@/core/auth';
import { updateUserProfile } from '@/modules/user/profile';
import { respData, respErr } from '@/lib/resp';

async function PATCH({ request }: { request: Request }) {
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: request.headers });

    if (!session?.user) {
      return respErr('Unauthorized');
    }

    const body = await request.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim() : undefined;
    const image =
      typeof body?.image === 'string' ? body.image.trim() : undefined;

    if (name !== undefined && name.length === 0) {
      return respErr('Name cannot be empty');
    }
    if (name !== undefined && name.length > 100) {
      return respErr('Name too long');
    }
    if (image !== undefined && image.length > 0) {
      try {
        const u = new URL(image);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return respErr('Invalid image URL');
        }
      } catch {
        return respErr('Invalid image URL');
      }
    }

    if (name === undefined && image === undefined) {
      return respErr('No changes');
    }

    const profile = await updateUserProfile(session.user.id, {
      name,
      image: image === '' ? null : image,
    });
    return profile ? respData(profile) : respErr('Internal error');
  } catch {
    return respErr('Internal error');
  }
}

export const Route = createFileRoute('/api/user/profile')({
  server: {
    handlers: { PATCH },
  },
});
