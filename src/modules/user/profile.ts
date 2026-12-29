import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { user } from '@/config/db/schema';

export async function isUserEmailVerified(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return !!row?.emailVerified;
}

export async function updateUserProfile(
  userId: string,
  updates: Partial<Pick<typeof user.$inferInsert, 'name' | 'image'>>
) {
  await db().update(user).set(updates).where(eq(user.id, userId));
  const [profile] = await db()
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return profile;
}
