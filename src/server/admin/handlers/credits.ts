import { enrichCredits } from '@/server/credits/enrich';
import { and, count, desc, eq, ne, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { credit, guestIdentity, user } from '@/config/db/schema';
import { respErr, respPage } from '@/lib/resp';
import { keywordMatch } from '@/lib/sql-search';

import { userRecordAccess } from '../operation-access';
import type { AdminHandlerContext } from '../types';

export async function GET({ request, actor }: AdminHandlerContext) {
  try {
    const access = userRecordAccess(actor);
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get('page') || '1'));
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get('pageSize') || '20'))
    );
    const offset = (page - 1) * pageSize;

    const transactionType = searchParams.get('transactionType');
    const status = searchParams.get('status');
    const scene = searchParams.get('scene');
    const userType = searchParams.get('userType');

    const search = searchParams.get('search');
    const userId = searchParams.get('userId');

    const conditions: SQL[] = [ne(credit.transactionType, 'receipt_part')];
    if (userId) conditions.push(eq(credit.userId, userId));
    if (transactionType)
      conditions.push(eq(credit.transactionType, transactionType));
    if (scene) conditions.push(eq(credit.transactionScene, scene));
    if (userType === 'user' || userType === 'guest')
      conditions.push(eq(user.type, userType));
    // Defaults to active records; status=all lifts the filter.
    if (!status) conditions.push(eq(credit.status, 'active'));
    else if (status !== 'all') conditions.push(eq(credit.status, status));
    const keyword = keywordMatch(search, {
      contains: [
        ...(access.orders ? [credit.transactionNo, credit.orderNo] : []),
        credit.userEmail,
        user.email,
        user.name,
        guestIdentity.email,
      ],
      exact: [credit.userId],
    });
    if (keyword) conditions.push(keyword);

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalResult] = await db()
      .select({ count: count() })
      .from(credit)
      .leftJoin(user, eq(user.id, credit.userId))
      .leftJoin(guestIdentity, eq(guestIdentity.id, credit.userId))
      .where(where);
    const total = totalResult.count;

    const rows = await db()
      .select({
        id: credit.id,
        userId: credit.userId,
        userEmail: credit.userEmail,
        userTableEmail: user.email,
        userName: user.name,
        userImage: user.image,
        userType: user.type,
        guestEmail: guestIdentity.email,
        transactionNo: credit.transactionNo,
        transactionType: credit.transactionType,
        transactionScene: credit.transactionScene,
        orderNo: credit.orderNo,
        subscriptionNo: credit.subscriptionNo,
        metadata: credit.metadata,
        credits: credit.credits,
        remainingCredits: credit.remainingCredits,
        description: credit.description,
        expiresAt: credit.expiresAt,
        status: credit.status,
        createdAt: credit.createdAt,
      })
      .from(credit)
      .leftJoin(user, eq(user.id, credit.userId))
      .leftJoin(guestIdentity, eq(guestIdentity.id, credit.userId))
      .where(where)
      .orderBy(desc(credit.createdAt))
      .limit(pageSize)
      .offset(offset);

    const features = await enrichCredits(rows, access);
    const credits = rows.map((r: (typeof rows)[number]) => {
      const {
        userTableEmail,
        metadata,
        guestEmail,
        orderNo,
        subscriptionNo,
        description,
        transactionNo,
        ...rest
      } = r;
      const hideOrder =
        !access.orders &&
        (orderNo ||
          transactionNo.startsWith('grant_') ||
          r.transactionScene === 'refund');
      const emails = [rest.userEmail, userTableEmail];
      const verifiedGuestEmail = rest.userType === 'guest' ? guestEmail : null;
      return {
        ...rest,
        ...(access.orders && { orderNo }),
        ...(access.subscriptions && { subscriptionNo }),
        ...(!hideOrder && { description, transactionNo }),
        guestEmail: verifiedGuestEmail,
        userEmail:
          rest.userType === 'guest'
            ? verifiedGuestEmail ||
              emails.find(
                (email) =>
                  email && !email.toLowerCase().endsWith('@guest.invalid')
              ) ||
              null
            : rest.userEmail || userTableEmail || null,
        feature: hideOrder ? null : (features.get(rest.id) ?? null),
      };
    });

    return respPage(credits, total);
  } catch {
    return respErr('Internal error');
  }
}
