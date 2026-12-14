import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { buildOpenApi } from '../config/openapi';
mkdirSync(path.join(process.cwd(), 'openapi'), { recursive: true });
writeFileSync(path.join(process.cwd(), 'openapi', 'openapi.json'), JSON.stringify(buildOpenApi(), null, 2));
// eslint-disable-next-line no-console
console.log('wrote openapi/openapi.json');
