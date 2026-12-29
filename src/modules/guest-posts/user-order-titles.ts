import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { guestPost, post } from '@/config/db/schema';

export async function getUserGuestPostTitles(userId: string, ids: string[]) {
  const titles = new Map<string, string>();
  const uniqueIds = [...new Set(ids)];
  // A page can contain up to 100 distinct references. Leave room for the owner
  // parameter under D1's 100 bound parameters limit.
  for (let index = 0; index < uniqueIds.length; index += 90) {
    const rows: { id: string; title: string | null }[] = await db()
      .select({ id: guestPost.id, title: post.title })
      .from(guestPost)
      .innerJoin(post, eq(post.id, guestPost.postId))
      .where(
        and(
          eq(guestPost.userId, userId),
          inArray(guestPost.id, uniqueIds.slice(index, index + 90))
        )
      );
    for (const { id, title } of rows) titles.set(id, title ?? '');
  }
  return titles;
}
