/** bidding & realtime — transactional outbox and notifications. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('outbox_events'))) {
    await knex.schema.createTable('outbox_events', (t) => {
      t.bigIncrements('id');
      t.string('aggregate_type', 40).notNullable();
      t.bigInteger('aggregate_id').unsigned().notNullable();
      t.string('event_type', 60).notNullable();
      t.json('payload').notNullable();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('published_at', { precision: 3 });
      t.integer('attempts').notNullable().defaultTo(0);
      t.string('last_error', 500);
      t.index(['published_at', 'id']);
    });
  }
  if (!(await knex.schema.hasTable('notifications'))) {
    await knex.schema.createTable('notifications', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('type', 50).notNullable();
      t.string('title', 200).notNullable();
      t.text('body');
      t.json('data');
      t.datetime('read_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id', 'read_at']);
    });
  }
};
exports.down = async (knex) => {
  await knex.schema.dropTableIfExists('notifications');
  await knex.schema.dropTableIfExists('outbox_events');
};
