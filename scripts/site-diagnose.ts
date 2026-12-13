import { readFileSync } from 'node:fs';

import { resolveCapabilities } from '../src/product/capabilities';

const site = JSON.parse(readFileSync(0, 'utf8'));
const flags = resolveCapabilities(site);
if (!Array.isArray(site.examples)) throw new Error('Expected examples array');
for (const id of site.examples) {
  if (
    (id === 'ai' && (!flags.ai || !flags.credits)) ||
    (id === 'text' && !flags.serverApi)
  )
    throw new Error('Disabled capability for ' + id);
}
console.log(JSON.stringify(flags));
