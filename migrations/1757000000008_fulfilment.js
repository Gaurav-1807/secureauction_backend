/** fulfilment — shipments, default reviews, invoices. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('shipments'))) {
    await knex.schema.createTable('shipments', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().unique().references('id').inTable('orders').onDelete('CASCADE');
      t.string('carrier', 100);
      t.string('tracking_number', 120);
      t.string('tracking_url', 300);
      t.string('status', 16).notNullable().defaultTo('SHIPPED'); // LABEL_CREATED/SHIPPED/IN_TRANSIT/DELIVERED/EXCEPTION/RETURNED
      t.datetime('shipped_at', { precision: 3 });
      t.datetime('delivered_at', { precision: 3 });
      t.json('proof_keys');
      t.string('provider_ref', 120);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
  if (!(await knex.schema.hasTable('default_reviews'))) {
    await knex.schema.createTable('default_reviews', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.bigInteger('buyer_id').unsigned().notNullable();
      t.string('claimed_reason', 500);
      t.string('status', 20).notNullable().defaultTo('OPEN'); // OPEN/EXCUSED/DEPOSIT_FORFEITED/RESTRICTED
      t.bigInteger('decided_by').unsigned();
      t.datetime('decided_at', { precision: 3 });
      t.string('notes', 500);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['order_id']);
    });
  }
  if (!(await knex.schema.hasTable('invoices'))) {
    await knex.schema.createTable('invoices', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.string('number', 40).notNullable().unique();
      t.bigInteger('issued_to_user_id').unsigned().notNullable();
      t.json('amounts');
      t.json('tax');
      t.string('pdf_key', 300);
      t.datetime('issued_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['invoices', 'default_reviews', 'shipments']) await knex.schema.dropTableIfExists(t);
};
