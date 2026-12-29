import site from '../product/site.json';
import { resolveCapabilities } from './capability-dependencies.mjs';

export { resolveCapabilities };
export type { Capability } from './capability-dependencies.mjs';

export const capabilities = resolveCapabilities(site);
