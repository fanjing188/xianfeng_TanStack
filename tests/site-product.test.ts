import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { isUserFeatureOn } from '../src/config/user-features';
import { capabilities, resolveCapabilities } from '../src/product/capabilities';
import { discoveryPages, toolNavigation } from '../src/product/navigation';
import { tools, validateTools, type Tool } from '../src/product/tools';

test('presets preserve unconfigured sites and reject unsafe partial dependencies', () => {
  assert(resolveCapabilities({}).legacy);
  assert(!resolveCapabilities({ preset: 'light' }).database);
  assert(resolveCapabilities({ preset: 'server' }).serverApi);
  assert(!resolveCapabilities({ preset: 'server' }).auth);
  assert(resolveCapabilities({ preset: 'saas' }).tasks);
  for (const overrides of [
    { auth: true },
    { admin: true },
    { billing: true },
    { ai: true },
    { tasks: true },
    { other: true },
    { credits: 1 },
  ]) {
    assert.throws(() => resolveCapabilities({ preset: 'light', overrides }));
  }
  assert.throws(() => resolveCapabilities({ preset: 'typo' }));
  if (!capabilities.credits)
    assert(!isUserFeatureOn({ credits_enabled: 'true' }, 'credits_enabled'));
});
test('registry rejects private indexing, duplicate paths and disabled execution', () => {
  const copy = { title: 'Test', description: 'Test tool' };
  const tool: Tool = {
    id: 'test',
    path: '/tools/test',
    category: 'test',
    execution: 'browser',
    requires: [],
    public: true,
    indexable: true,
    en: copy,
    zh: copy,
  };
  assert.throws(() => validateTools([tool, { ...tool, id: 'other' }]));
  assert.throws(() => validateTools([{ ...tool, public: false }]));
  assert.throws(() =>
    validateTools([{ ...tool, path: '/tools/private?input=test' }])
  );
  assert.throws(() =>
    validateTools(
      [{ ...tool, execution: 'server' }],
      resolveCapabilities({ preset: 'light' })
    )
  );
});
test('registered tools have file routes, localized navigation and consistent indexing', () => {
  for (const tool of tools) {
    assert(
      ['.tsx', '/index.tsx', '/route.tsx'].some((ext) =>
        existsSync('src/routes' + tool.path + ext)
      ),
      tool.path
    );
    for (const lang of ['en', 'zh'] as const)
      assert.equal(
        toolNavigation(lang).some(
          (t) => t.href === tool.path && t.label === tool[lang].title
        ),
        tool.public
      );
    assert.equal(
      discoveryPages.some((p) => p.path === tool.path),
      tool.public && tool.indexable
    );
  }
});
