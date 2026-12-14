/* Multi-target migration runner. Today the only target is DATABASE_URL; the shape
 * is kept so a second database can be added exactly as Flomiz added ADMIN_DATABASE_URL. */
const path = require('path');
const { spawnSync } = require('child_process');
require('dotenv').config();

const [direction = 'up', ...rest] = process.argv.slice(2);
const command = direction === 'down' ? 'migrate:rollback' : 'migrate:latest';
const bin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'knex.cmd' : 'knex');

const targets = [{ name: 'primary', varName: 'DATABASE_URL' }];

for (const t of targets) {
  if (!process.env[t.varName]) {
    console.error(`[migrate-all] ${t.varName} not set — cannot migrate ${t.name}`);
    process.exit(1);
  }
  console.log(`\n[migrate-all] === ${t.name} DB (${t.varName}) ===`);
  const res = spawnSync(bin, [command, '--knexfile', 'knexfile.js', ...rest], {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: process.env[t.varName] },
  });
  if (res.status !== 0) {
    console.error(`[migrate-all] ${t.name} migration FAILED (exit ${res.status})`);
    process.exit(res.status || 1);
  }
}
console.log('\n[migrate-all] all targets done.');
