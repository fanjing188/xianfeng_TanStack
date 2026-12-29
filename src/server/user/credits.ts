import { enrichCredits, userCreditFeature } from '@/server/credits/enrich';

import { listUserCreditHistory } from '@/modules/credits/user-history';

export async function getUserCreditHistory(
  params: Parameters<typeof listUserCreditHistory>[0]
) {
  const { rows, total } = await listUserCreditHistory(params);
  const features = await enrichCredits(rows);
  const items = rows.map(({ userId, metadata, orderNo, ...row }) => ({
    ...row,
    feature: userCreditFeature(features.get(row.id)),
  }));
  return { items, total };
}
