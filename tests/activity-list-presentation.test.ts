import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  activityFilterState,
  selectableTrialTools,
} from '../src/lib/activity-operations-v2';

test('enabled signup is counted once with active campaigns and limited or paused campaigns remain distinct', () => {
  const states = [
    'active',
    'enabled',
    'paused',
    'disabled',
    'cap',
    'day',
    'scheduled',
    'draft',
  ];
  assert.deepEqual(states.map(activityFilterState), [
    'active',
    'active',
    'paused',
    'disabled',
    'cap',
    'day',
    'scheduled',
    'draft',
  ]);
});

test('trial picker uses registered task tools and image offers and omits catalog entries that cannot submit', () => {
  assert.deepEqual(
    selectableTrialTools(
      [
        { id: 'ai', public: true, execution: 'ai' },
        { id: 'queue', public: true, execution: 'task' },
        { id: 'private', public: false, execution: 'task' },
        { id: 'compress', public: true, execution: 'browser' },
      ],
      ['ai', 'image']
    ),
    ['ai', 'queue', 'image']
  );
  assert.deepEqual(selectableTrialTools([], []), []);
});
