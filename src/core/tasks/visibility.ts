import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import { taskRequest, taskRun, user } from '@/config/db/schema';
import { userTaskTypes } from '@/config/tasks';

// Manual maintenance may have a real administrator as its owner. Require
// both a human account and a registered product task, including on direct reads.
export function visibleUserRun() {
  const types = userTaskTypes();
  return and(
    isNull(taskRun.deletedAt),
    inArray(user.type, ['user', 'guest']),
    // Only server-registered codes are inlined by Drizzle. Adding task types
    // must not consume D1's bind slots for the user's filters and pagination.
    or(
      ...types.map(({ key, category }) =>
        and(eq(taskRun.typeKey, key), eq(taskRun.category, category))
      )
    )?.inlineParams() ?? sql`1 = 0`
  );
}

// Pre-acceptance validation may fail before an owner has been identified.
export function visibleUserRequest() {
  return and(
    inArray(
      taskRequest.typeKey,
      userTaskTypes().map(({ key }) => key)
    ).inlineParams(),
    or(isNull(taskRequest.userId), inArray(user.type, ['user', 'guest']))
  );
}
