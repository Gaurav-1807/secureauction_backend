/** disputes — cases, messages, evidence, events. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  if (!(await knex.schema.hasTable('disputes'))) {
    await knex.schema.createTable('disputes', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.bigInteger('opened_by').unsigned().notNullable();
      t.bigInteger('respondent_id').unsigned();
      t.string('reason', 24).notNullable(); // NOT_RECEIVED/DAMAGED/NOT_AS_DESCRIBED/COUNTERFEIT/PAYMENT_ISSUE/OTHER
      t.text('description');
      t.string('status', 16).notNullable().defaultTo('OPEN'); // OPEN/AWAITING_SELLER/UNDER_REVIEW/RESOLVED/REJECTED/APPEALED/CLOSED
      t.datetime('seller_response_deadline_at', { precision: 3 });
      t.bigInteger('assigned_to').unsigned();
      t.string('resolution', 20); // REFUND_FULL/REFUND_PARTIAL/RELEASE_SELLER/DEPOSIT_FORFEIT/ACCOUNT_ACTION/NO_ACTION
      t.bigInteger('resolution_amount_minor');
      t.string('resolution_reason', 500);
      t.bigInteger('resolved_by').unsigned();
      t.datetime('resolved_at', { precision: 3 });
      t.bigInteger('journal_id').unsigned();
      t.datetime('appeal_deadline_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['status']);
      t.index(['order_id']);
    });
  }
  if (!(await knex.schema.hasTable('dispute_messages'))) {
    await knex.schema.createTable('dispute_messages', (t) => {
      t.bigIncrements('id');
      t.bigInteger('dispute_id').unsigned().notNullable().references('id').inTable('disputes').onDelete('CASCADE');
      t.bigInteger('author_id').unsigned().notNullable();
      t.text('body').notNullable();
      t.string('visibility', 10).notNullable().defaultTo('PARTIES'); // PARTIES/INTERNAL
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['dispute_id', 'id']);
    });
  }
  if (!(await knex.schema.hasTable('dispute_evidence'))) {
    await knex.schema.createTable('dispute_evidence', (t) => {
      t.bigIncrements('id');
      t.bigInteger('dispute_id').unsigned().notNullable().references('id').inTable('disputes').onDelete('CASCADE');
      t.bigInteger('uploaded_by').unsigned().notNullable();
      t.string('storage_key', 300).notNullable();
      t.string('mime', 100);
      t.integer('size');
      t.string('sha256', 64);
      t.string('description', 255);
      t.string('scan_status', 16).notNullable().defaultTo('CLEAN');
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
  if (!(await knex.schema.hasTable('dispute_events'))) {
    await knex.schema.createTable('dispute_events', (t) => {
      t.bigIncrements('id');
      t.bigInteger('dispute_id').unsigned().notNullable().references('id').inTable('disputes').onDelete('CASCADE');
      t.string('type', 40).notNullable();
      t.bigInteger('actor_id').unsigned();
      t.json('payload');
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['dispute_events', 'dispute_evidence', 'dispute_messages', 'disputes']) await knex.schema.dropTableIfExists(t);
};
