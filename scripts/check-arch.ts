import { tools } from '../src/product/tools';
import { runArchChecks } from './arch';

const violations = runArchChecks(process.cwd(), tools);
if (violations.length) {
  for (const v of violations) {
    console.error(`[${v.rule}] ${v.file}: ${v.message}`);
  }
  process.exit(1);
}
console.log(
  'Architecture checks passed (layer boundaries, API access gate, tools parity, i18n parity, RBAC seeds)'
);
