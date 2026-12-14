/** admin — feature flags. */
exports.up = async (knex) => {
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('feature_flags'))) {
    await knex.schema.createTable('feature_flags', (t) => {
      t.string('key', 80).primary();
      t.boolean('enabled').notNullable().defaultTo(false);
      t.json('rules');
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
    });
  }
};
exports.down = async (knex) => { await knex.schema.dropTableIfExists('feature_flags'); };
