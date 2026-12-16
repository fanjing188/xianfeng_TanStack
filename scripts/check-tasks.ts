import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { imageTools } from '../src/config/ai-tools';
import { defineTaskType, taskTypes } from '../src/config/tasks';
import { productTools } from '../src/product/tools';

// Built-in examples are simulated. Only product image generators require models.
for (const tool of productTools) {
  if (tool.execution === 'ai' && tool.category === 'image') {
    assert(
      imageTools.byId.has(tool.id),
      'Missing image generation registration for ' +
        tool.id +
        ' in src/config/ai-tools.ts'
    );
  }
}

const keys = new Set<string>();
for (const type of taskTypes) {
  defineTaskType(type);
  assert(!keys.has(type.key), 'Duplicate task type: ' + type.key);
  keys.add(type.key);
  for (const fields of [type.stages, type.parameterFields])
    assert.equal(
      new Set(fields).size,
      fields.length,
      'Duplicate task field: ' + type.key
    );
}
assert(keys.has('ai'), 'AI compatibility definition missing');
for (const dialect of ['mysql', 'postgres', 'sqlite']) {
  const source = readFileSync(
    'src/config/db/schema.' + dialect + '.ts',
    'utf8'
  );
  for (const table of ['task_run', 'task_request', 'task_event'])
    assert(source.includes("'" + table + "'"), dialect + ' missing ' + table);
}
for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
  if (
    !/\.tsx?$/.test(file) ||
    file.startsWith('paraglide/') ||
    ['core/tasks/index.ts', 'modules/ai-tasks/service.ts'].includes(file)
  )
    continue;
  const source = readFileSync('src/' + file, 'utf8');
  assert(
    !/\.(insert|update|delete)\s*\(\s*(?:schema\.)?(?:taskRun|taskEvent|taskRequest|aiTask)\s*\)/.test(
      source
    ),
    'Task write outside service: ' + file
  );
}
console.log('Task registry, schema templates and direct write checks passed');
