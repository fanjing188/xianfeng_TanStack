// Existing product imports continue to use the shared engine resolver.
export {
  capabilities,
  resolveCapabilities,
  type Capability,
} from '../lib/capabilities';
export type SitePreset = 'legacy' | 'saas' | 'server' | 'light';
