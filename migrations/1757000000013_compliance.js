/** compliance — versioned policy documents and recorded consents. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('policy_documents'))) {
    await knex.schema.createTable('policy_documents', (t) => {
      t.bigIncrements('id');
      t.string('type', 20).notNullable(); // TERMS/PRIVACY/AUCTION_RULES/DEPOSIT_TERMS
      t.integer('version').notNullable();
      t.text('content_md');
      t.datetime('effective_from', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['type', 'version']);
    });
  }
  if (!(await knex.schema.hasTable('user_consents'))) {
    await knex.schema.createTable('user_consents', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('policy_document_id').unsigned().notNullable();
      t.datetime('accepted_at', { precision: 3 }).notNullable().defaultTo(now);
      t.string('ip', 64);
      t.index(['user_id']);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['user_consents', 'policy_documents']) await knex.schema.dropTableIfExists(t);
};
