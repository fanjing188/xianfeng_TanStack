import { guestPostOrderReference } from '@/modules/guest-posts/service';
import { getUserGuestPostTitles } from '@/modules/guest-posts/user-order-titles';
import { listUserOrders } from '@/modules/payment/user-orders';

const guestPostPrefix = guestPostOrderReference('');

export async function getUserOrderHistory(
  params: Parameters<typeof listUserOrders>[0]
) {
  const { rows, total } = await listUserOrders(params);
  const orders = rows.map(({ reference, ...details }) => ({
    details,
    guestPostId: reference?.startsWith(guestPostPrefix)
      ? reference.slice(guestPostPrefix.length)
      : '',
  }));
  const titles = await getUserGuestPostTitles(
    params.userId,
    orders.flatMap(({ guestPostId }) => (guestPostId ? [guestPostId] : []))
  );
  const items = orders.map(({ details, guestPostId }) => {
    const title = titles.get(guestPostId);
    return {
      ...details,
      guestPost: title === undefined ? null : { id: guestPostId, title },
    };
  });
  return { items, total };
}
