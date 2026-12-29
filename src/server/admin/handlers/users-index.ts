import {
  and,
  count,
  desc,
  eq,
  exists,
  inArray,
  notExists,
  type SQL,
} from 'drizzle-orm';

import { db } from '@/core/db';
import { role, user, userRole } from '@/config/db/schema';
import { signupSource } from '@/modules/analytics/service';
import { getBalance } from '@/modules/credits/service';
import { effectiveUserRole } from '@/modules/rbac/service';
import { respData, respErr } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';

import { userRecordAccess } from '../operation-access';
import type { AdminHandlerContext } from '../types';

export async function GET({ request, actor }: AdminHandlerContext) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get('pageSize') || '20'))
    );
    const offset = (page - 1) * pageSize;
    const search = searchParams.get('search');

    // Guest and agent identities have dedicated admin pages.
    const conditions: SQL[] = [eq(user.type, 'user')];
    const keyword = keywordMatch(search, {
      contains: [user.email, user.name],
      exact: [user.id],
    });
    if (keyword) conditions.push(keyword);
    const source = signupSource();
    const sourceFilter = searchParams.get('source');
    const utmSource = searchParams.get('utm_source');
    const roleFilter = searchParams.get('role');
    const effectiveRole = effectiveUserRole(new Date());
    if (sourceFilter !== null) conditions.push(eq(source, sourceFilter));
    if (utmSource !== null) conditions.push(eq(user.utmSource, utmSource));
    if (roleFilter) {
      const regular = roleFilter === '__regular__';
      const matchingRole = db()
        .select({ id: userRole.id })
        .from(userRole)
        .innerJoin(role, eq(userRole.roleId, role.id))
        .where(
          and(
            eq(userRole.userId, user.id),
            effectiveRole,
            regular ? undefined : eq(role.name, roleFilter)
          )
        );
      conditions.push(regular ? notExists(matchingRole) : exists(matchingRole));
    }
    const where = and(...conditions);

    const [totalResult] = await db()
      .select({ count: count() })
      .from(user)
      .where(where);
    const total = totalResult.count;

    const users = await db()
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        createdAt: user.createdAt,
        source,
        utmSource: user.utmSource,
        utmMedium: user.utmMedium,
        utmCampaign: user.utmCampaign,
        referrer: user.referrer,
        ip: user.ip,
      })
      .from(user)
      .where(where)
      .orderBy(desc(user.createdAt))
      .limit(pageSize)
      .offset(offset);

    // Effective roles only — same rule as permission checks (active, unexpired).
    const ids = users.map((u: (typeof users)[number]) => u.id);
    const roleRows = ids.length
      ? await db()
          .select({
            userId: userRole.userId,
            name: role.name,
            title: role.title,
          })
          .from(userRole)
          .innerJoin(role, eq(userRole.roleId, role.id))
          .where(and(inArray(userRole.userId, ids), effectiveRole))
      : [];
    const rolesByUser = new Map<string, { name: string; title: string }[]>();
    for (const r of roleRows as {
      userId: string;
      name: string;
      title: string;
    }[]) {
      const list = rolesByUser.get(r.userId) ?? [];
      list.push({ name: r.name, title: r.title });
      rolesByUser.set(r.userId, list);
    }

    const { credits } = userRecordAccess(actor);
    const items = await Promise.all(
      users.map(async (u: (typeof users)[number]) => ({
        ...u,
        ...(credits && { credits: await getBalance(u.id) }),
        roles: rolesByUser.get(u.id) ?? [],
      }))
    );

    const activeRoles = await db()
      .select({ name: role.name, title: role.title })
      .from(role)
      .where(eq(role.status, 'active'))
      .orderBy(role.title, role.name);
    return respData({ items, total, activeRoles });
  } catch (error: any) {
    return respErr(error.message || 'Internal error');
  }
}
