/* Migrate the dedicated test database before the suite (pretest hook). */
require('dotenv').config({ path: '.env.testcase' });
const { execSync } = require('child_process');
try {
  execSync('npx knex migrate:latest --knexfile knexfile.js --env test', { stdio: 'inherit', env: process.env });
} catch (e) {
  console.error('[test-migrate] failed — is a MySQL test database reachable?', e.message);
  process.exit(1);
}
