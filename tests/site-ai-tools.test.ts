import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { imageTools } from '../src/config/ai-tools';
import { createImageTools } from '../src/lib/ai-tools';
import { getSettings } from '../src/modules/config/settings';

test('registered tools expose every model exactly once and have bilingual labels', () => {
  const settings = getSettings().filter((s) => s.group === 'image_tools');
  assert.deepEqual(
    settings.map((s) => s.name),
    imageTools.settings.map((s) => s.name)
  );
  for (const lang of ['zh', 'en']) {
    const messages = JSON.parse(
      readFileSync('messages/' + lang + '.json', 'utf8')
    );
    for (const tool of imageTools.tools) {
      assert.ok(messages['admin.aiTools.tool.' + tool.key]?.trim(), tool.key);
      for (const mode of tool.modes) {
        const { setting, model } = imageTools.resolve({}, tool.key, mode);
        assert.ok(model);
        assert.equal(settings.filter((s) => s.name === setting).length, 1);
      }
    }
  }
});

test('inherit effective model, independently override and reset; validate registrations', () => {
  const a = {
    key: 'base',
    id: 'base-image',
    modes: ['smart', 'professional'],
  } as const;
  const b = {
    key: 'child',
    id: 'child-image',
    modes: ['smart'],
    inherit: 'base',
  } as const;
  const defaults = { smart: 'first', professional: 'pro' };
  const registry = createImageTools([a, b], defaults);
  const configs = {
    studio_shared_smart_model: 'shared',
    studio_base_smart_model: 'editor',
    studio_child_smart_model: 'local',
  };
  assert.equal(registry.resolve(configs, 'child', 'smart').model, 'local');
  configs.studio_child_smart_model = '';
  assert.equal(registry.resolve(configs, 'child', 'smart').model, 'editor');
  configs.studio_base_smart_model = '';
  assert.equal(registry.resolve(configs, 'child', 'smart').model, 'shared');
  assert.equal(registry.resolve({}, 'child', 'smart').model, 'first');
  assert.throws(() => registry.resolve({}, 'child', 'professional'));
  assert.throws(() => registry.resolve({}, 'missing', 'smart'));
  assert.throws(() =>
    registry.validate('studio_child_professional_model', 'oops')
  );
  assert.throws(() =>
    registry.validate('studio_shared_smart_model', 'https://invalid model')
  );
  assert.throws(() => createImageTools([a, a], defaults));
  assert.throws(() => createImageTools([a, { ...b, id: a.id }], defaults));
  assert.throws(() => createImageTools([b], defaults));
  assert.throws(() =>
    createImageTools([{ ...a, inherit: 'child' }, b], defaults)
  );
  assert.throws(() =>
    createImageTools(
      [
        { ...b, modes: ['professional'] },
        { ...a, modes: ['smart'] },
      ],
      defaults
    )
  );
});

test('a large registry generates unique settings and isolates unrelated tools', () => {
  const tools = Array.from({ length: 100 }, (_, i) => ({
    key: 'tool_' + i,
    id: 'tool-' + i,
    modes: ['smart', 'professional'] as const,
  }));
  const registry = createImageTools(tools, {
    smart: 'standard-v1',
    professional: 'pro-v1',
  });
  assert.equal(new Set(registry.settings.map((s) => s.name)).size, 202);
  const configs = {
    studio_shared_smart_model: 'shared-v2',
    studio_tool_99_smart_model: 'custom',
  };
  assert.equal(registry.resolve(configs, 'tool_0', 'smart').model, 'shared-v2');
  assert.equal(registry.resolve(configs, 'tool_99', 'smart').model, 'custom');
  assert.equal(
    registry.resolve(configs, 'tool_99', 'professional').model,
    'pro-v1'
  );
});
