import assert from 'node:assert/strict';
import test from 'node:test';

import {
  localizeBilingualText,
  localizedActivityName,
  localizedRewardTitle,
} from '../src/lib/activity-admin';

test('localizeBilingualText extracts the active locale from EN / ZH and ZH / EN snapshots', () => {
  assert.equal(
    localizeBilingualText('Daily Check-in / 每日签到', 'zh'),
    '每日签到'
  );
  assert.equal(
    localizeBilingualText('Daily Check-in / 每日签到', 'zh-CN'),
    '每日签到'
  );
  assert.equal(
    localizeBilingualText('Daily Check-in / 每日签到', 'en'),
    'Daily Check-in'
  );
  assert.equal(
    localizeBilingualText('January / Morning / 一月晨间签到', 'zh'),
    '一月晨间签到'
  );
  assert.equal(
    localizeBilingualText('January / Morning / 一月晨间签到', 'en'),
    'January / Morning'
  );
  assert.equal(
    localizeBilingualText('一月晨间签到 / January / Morning', 'zh'),
    '一月晨间签到'
  );
  assert.equal(
    localizeBilingualText('一月晨间签到 / January / Morning', 'en'),
    'January / Morning'
  );
});

test('localizeBilingualText preserves single-language slash labels and numeric ratios', () => {
  assert.equal(
    localizeBilingualText('2026 Q4 / Rewards', 'zh'),
    '2026 Q4 / Rewards'
  );
  assert.equal(localizeBilingualText('新春 / 元宵', 'en'), '新春 / 元宵');
  assert.equal(localizeBilingualText('10 / 20 积分', 'zh'), '10 / 20 积分');
  assert.equal(localizeBilingualText('', 'zh'), '');
  assert.equal(localizeBilingualText(null, 'en'), '');
});

test('reward receipts collapse repeated snapshots without changing ordinary labels', () => {
  for (const title of ['Welcome', '每日签到', 'January / Morning', '10 / 10']) {
    assert.equal(localizedRewardTitle(title + ' / ' + title, 'en'), title);
  }
  assert.equal(localizedRewardTitle('Daily / 每日签到', 'zh'), '每日签到');
  assert.equal(
    localizedRewardTitle('January / Morning', 'en'),
    'January / Morning'
  );
  assert.equal(localizeBilingualText('10 / 10', 'en'), '10 / 10');
});

test('localizedActivityName prefers locale, falls back cleanly, and strips bilingual duplicates', () => {
  assert.equal(
    localizedActivityName('zh', 'Spring Event', '春日活动'),
    '春日活动'
  );
  assert.equal(
    localizedActivityName('en', 'Spring Event', '春日活动'),
    'Spring Event'
  );
  assert.equal(localizedActivityName('zh', 'Spring Event', ''), 'Spring Event');
  assert.equal(
    localizedActivityName(
      'zh',
      'Spring Event / 春日活动',
      'Spring Event / 春日活动'
    ),
    '春日活动'
  );
  assert.equal(
    localizedActivityName(
      'en',
      '春日活动 / Spring Event',
      '春日活动 / Spring Event'
    ),
    'Spring Event'
  );
});
