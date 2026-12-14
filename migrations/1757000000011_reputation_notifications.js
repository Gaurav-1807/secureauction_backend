/** reputation & notifications — reviews, reputation snapshots, notification preferences. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('reviews'))) {
    await knex.schema.createTable('reviews', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.bigInteger('reviewer_id').unsigned().notNullable();
      t.bigInteger('reviewee_id').unsigned().notNullable();
      t.string('role', 10).notNullable(); // AS_BUYER / AS_SELLER
      t.tinyint('rating').notNullable();
      t.text('comment');
      t.string('status', 10).notNullable().defaultTo('PUBLISHED'); // PUBLISHED/HIDDEN/REPORTED
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['order_id', 'reviewer_id']);
      t.index(['reviewee_id']);
    });
  }
  if (!(await knex.schema.hasTable('reputation_snapshots'))) {
    await knex.schema.createTable('reputation_snapshots', (t) => {
      t.bigInteger('user_id').unsigned().primary().references('id').inTable('users').onDelete('CASCADE');
      t.integer('completed_orders').notNullable().defaultTo(0);
      t.integer('disputes_lost').notNullable().defaultTo(0);
      t.integer('defaults').notNullable().defaultTo(0);
      t.decimal('avg_rating', 3, 2).notNullable().defaultTo(0);
      t.integer('review_count').notNullable().defaultTo(0);
      t.datetime('computed_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
  if (!(await knex.schema.hasTable('notification_preferences'))) {
    await knex.schema.createTable('notification_preferences', (t) => {
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('channel', 12).notNullable(); // IN_APP/EMAIL/SMS/PUSH
      t.string('category', 30).notNullable();
      t.boolean('enabled').notNullable().defaultTo(true);
      t.primary(['user_id', 'channel', 'category']);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['notification_preferences', 'reputation_snapshots', 'reviews']) await knex.schema.dropTableIfExists(t);
};
