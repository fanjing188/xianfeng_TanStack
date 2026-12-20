export const activityEngineKeys = [
  'guest_trial',
  'daily_checkin',
  'once_claim',
  'pack_bonus',
  'signup_bonus',
] as const;

export const creatableActivityEngineKeys = [
  'guest_trial',
  'daily_checkin',
  'once_claim',
  'pack_bonus',
] as const;

export type ActivityEngineKey = (typeof activityEngineKeys)[number];
export type CreatableActivityEngineKey =
  (typeof creatableActivityEngineKeys)[number];

export interface ActivityEngineDefinition {
  key: ActivityEngineKey;
  nameZh: string;
  nameEn: string;
  riskCapable: boolean;
  multiInstance: boolean;
  readPermission: string;
  writePermission: string;
}

export const activityEngines: readonly ActivityEngineDefinition[] = [
  {
    key: 'guest_trial',
    nameZh: '访客免费体验',
    nameEn: 'Guest Free Trial',
    riskCapable: true,
    multiInstance: true,
    readPermission: 'admin.guest.read',
    writePermission: 'admin.promotions.write',
  },
  {
    key: 'daily_checkin',
    nameZh: '周期签到领积分',
    nameEn: 'Daily Check-in',
    riskCapable: true,
    multiInstance: true,
    readPermission: 'admin.rewards.read',
    writePermission: 'admin.rewards.create',
  },
  {
    key: 'once_claim',
    nameZh: '单次限时领积分',
    nameEn: 'Limited-Time Claim',
    riskCapable: true,
    multiInstance: true,
    readPermission: 'admin.rewards.read',
    writePermission: 'admin.rewards.create',
  },
  {
    key: 'pack_bonus',
    nameZh: '购包加赠积分',
    nameEn: 'Credit Pack Bonus',
    riskCapable: false,
    multiInstance: true,
    readPermission: 'admin.promotions.read',
    writePermission: 'admin.promotions.pack.write',
  },
  {
    key: 'signup_bonus',
    nameZh: '注册有礼',
    nameEn: 'Signup Bonus',
    riskCapable: false,
    multiInstance: false,
    readPermission: 'admin.settings.read',
    writePermission: 'admin.settings.write',
  },
];

export function getActivityEngine(
  key: ActivityEngineKey
): ActivityEngineDefinition;
export function getActivityEngine(
  key: string
): ActivityEngineDefinition | undefined;
export function getActivityEngine(key: string) {
  return activityEngines.find((engine) => engine.key === key);
}

export function isRiskCapableEngine(key: string) {
  return getActivityEngine(key)?.riskCapable === true;
}

export function engineForRewardKind(kind: 'daily' | 'once') {
  return kind === 'daily' ? 'daily_checkin' : 'once_claim';
}
