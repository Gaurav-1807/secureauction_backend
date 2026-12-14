/* Create a timestamped migration, Flomiz-style (13-digit ms prefix, kebab name). */
const fs = require('fs');
const path = require('path');

const name = process.argv[2];
if (!name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
  console.error('usage: npm run migrate:create <kebab-case-name>');
  process.exit(1);
}
const file = path.join(__dirname, '..', 'migrations', `${Date.now()}_${name}.js`);
fs.writeFileSync(
  file,
  `/**
 * ${name}
 * One logical change per migration. MySQL DDL auto-commits, so guard with
 * hasTable/hasColumn and keep each file to a single change.
 */
exports.up = async (knex) => {
  // await knex.schema.createTable('example', (t) => { t.bigIncrements('id'); });
};

exports.down = async (knex) => {
  // await knex.schema.dropTableIfExists('example');
};
`,
);
console.log('created', path.relative(process.cwd(), file));
