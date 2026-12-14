/** risk & fraud — rules, signals, flags, score history. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('risk_rules'))) {
    await knex.schema.createTable('risk_rules', (t) => {
      t.bigIncrements('id');
      t.string('key', 60).notNullable().unique();
      t.string('description', 255);
      t.integer('weight').notNullable().defaultTo(0);
      t.integer('decay_days').notNullable().defaultTo(30);
      t.string('severity', 10).notNullable().defaultTo('LOW');
      t.boolean('enabled').notNullable().defaultTo(true);
      t.json('config');
      t.integer('version').notNullable().defaultTo(1);
    });
  }
  if (!(await knex.schema.hasTable('risk_signals'))) {
    await knex.schema.createTable('risk_signals', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('auction_id').unsigned();
      t.string('rule_key', 60).notNullable();
      t.integer('points').notNullable();
      t.json('details');
      t.datetime('expires_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id', 'expires_at']);
    });
  }
  if (!(await knex.schema.hasTable('fraud_flags'))) {
    await knex.schema.createTable('fraud_flags', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned();
      t.bigInteger('auction_id').unsigned();
      t.bigInteger('order_id').unsigned();
      t.string('type', 80).notNullable();
      t.string('severity', 10).notNullable().defaultTo('MEDIUM');
      t.decimal('score', 5, 2).notNullable().defaultTo(0);
      t.string('status', 12).notNullable().defaultTo('OPEN'); // OPEN/REVIEWED/DISMISSED/CONFIRMED
      t.bigInteger('assigned_to').unsigned();
      t.string('notes', 500);
      t.bigInteger('resolved_by').unsigned();
      t.datetime('resolved_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['status', 'severity']);
    });
  }
  if (!(await knex.schema.hasTable('risk_score_history'))) {
    await knex.schema.createTable('risk_score_history', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.decimal('score', 5, 2).notNullable();
      t.json('reasons');
      t.datetime('computed_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id', 'computed_at']);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['risk_score_history', 'fraud_flags', 'risk_signals', 'risk_rules']) await knex.schema.dropTableIfExists(t);
};
