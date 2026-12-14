/* Knex migration config — mirrors the role of Flomiz's .migration.config.js. */
require('dotenv').config();

/** @type {import('knex').Knex.Config} */
const base = {
  client: 'mysql2',
  connection: process.env.DATABASE_URL || 'mysql://root@127.0.0.1:3306/secureauction',
  pool: {
    min: Number(process.env.DATABASE_POOL_MIN ?? 0),
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  },
  migrations: {
    directory: './migrations',
    tableName: 'knex_migrations',
    extension: 'js',
    loadExtensions: ['.js'],
    disableMigrationsListValidation: false,
    disableTransactions: true,
  },
};

module.exports = {
  development: base,
  test: { ...base, connection: process.env.DATABASE_URL || 'mysql://root@127.0.0.1:3306/secureauction_test' },
  staging: base,
  production: base,
};
