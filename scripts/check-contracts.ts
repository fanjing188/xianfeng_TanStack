import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

import * as mysql from '../src/config/db/schema.mysql';
import * as postgres from '../src/config/db/schema.postgres';
import * as sqlite from '../src/config/db/schema.sqlite';
import { adminOperations } from '../src/lib/admin-operations';
import { checkRoutes, checkSchemas, columns } from './contracts';

checkSchemas({ sqlite, postgres, mysql });
const dir = 'src/routes/api/admin';
const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
  (file) => /\.[jt]sx?$/.test(file)
);
checkRoutes(
  Object.fromEntries(
    files.map((file) => [
      file.split(sep).join('/'),
      readFileSync(join(dir, file), 'utf8'),
    ])
  ),
  adminOperations
);
console.log(
  'Verified',
  columns(sqlite).length,
  'columns per schema and',
  adminOperations.length,
  'admin operations'
);
