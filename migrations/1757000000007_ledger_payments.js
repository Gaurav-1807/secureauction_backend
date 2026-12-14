/** money — double-entry ledger, holds, payment intents/webhooks, orders, refunds, payouts. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('ledger_accounts'))) {
    await knex.schema.createTable('ledger_accounts', (t) => {
      t.bigIncrements('id');
      t.string('owner_type', 12).notNullable(); // PLATFORM / USER / ORDER
      t.bigInteger('owner_id').unsigned().notNullable();
      t.string('kind', 12).notNullable(); // CASH / AVAILABLE / HELD / ESCROW / FEES / EXTERNAL
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.bigInteger('balance_minor').notNullable().defaultTo(0);
      t.integer('version').notNullable().defaultTo(0);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['owner_type', 'owner_id', 'kind', 'currency']);
    });
  }
  if (!(await knex.schema.hasTable('ledger_journals'))) {
    await knex.schema.createTable('ledger_journals', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.string('kind', 24).notNullable();
      t.string('reference_type', 40);
      t.string('reference_id', 64);
      t.string('description', 255);
      t.bigInteger('created_by').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['reference_type', 'reference_id']);
    });
  }
  if (!(await knex.schema.hasTable('ledger_entries'))) {
    await knex.schema.createTable('ledger_entries', (t) => {
      t.bigIncrements('id');
      t.bigInteger('journal_id').unsigned().notNullable().references('id').inTable('ledger_journals').onDelete('CASCADE');
      t.bigInteger('account_id').unsigned().notNullable().references('id').inTable('ledger_accounts');
      t.string('direction', 6).notNullable(); // DEBIT / CREDIT
      t.bigInteger('amount_minor').notNullable();
      t.bigInteger('balance_after_minor').notNullable();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['account_id', 'id']);
    });
  }
  if (!(await knex.schema.hasTable('holds'))) {
    await knex.schema.createTable('holds', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users');
      t.string('purpose', 12).notNullable(); // DEPOSIT / PURCHASE
      t.bigInteger('amount_minor').notNullable();
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.string('status', 12).notNullable().defaultTo('ACTIVE'); // ACTIVE/RELEASED/CAPTURED/FORFEITED/EXPIRED
      t.bigInteger('auction_id').unsigned();
      t.bigInteger('order_id').unsigned();
      t.bigInteger('journal_id').unsigned();
      t.datetime('expires_at', { precision: 3 });
      t.datetime('released_at', { precision: 3 });
      t.string('reason', 255);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id', 'status']);
    });
  }
  if (!(await knex.schema.hasTable('payment_intents'))) {
    await knex.schema.createTable('payment_intents', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users');
      t.string('purpose', 12).notNullable(); // DEPOSIT / PURCHASE / TOPUP
      t.bigInteger('amount_minor').notNullable();
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.string('provider', 16).notNullable();
      t.string('provider_intent_id', 120);
      t.string('status', 16).notNullable().defaultTo('CREATED');
      t.bigInteger('order_id').unsigned();
      t.bigInteger('auction_id').unsigned();
      t.string('failure_code', 40);
      t.datetime('confirmed_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
  if (!(await knex.schema.hasTable('payment_webhook_events'))) {
    await knex.schema.createTable('payment_webhook_events', (t) => {
      t.bigIncrements('id');
      t.string('provider', 16).notNullable();
      t.string('provider_event_id', 120).notNullable();
      t.string('type', 60);
      t.json('payload');
      t.boolean('signature_valid').notNullable().defaultTo(false);
      t.datetime('received_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('processed_at', { precision: 3 });
      t.string('processing_error', 500);
      t.unique(['provider', 'provider_event_id']);
    });
  }
  if (!(await knex.schema.hasTable('orders'))) {
    await knex.schema.createTable('orders', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('auction_id').unsigned().notNullable().unique().references('id').inTable('auctions');
      t.bigInteger('buyer_id').unsigned().notNullable().references('id').inTable('users');
      t.bigInteger('seller_id').unsigned().notNullable().references('id').inTable('users');
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.bigInteger('item_price_minor').notNullable();
      t.bigInteger('buyer_fee_minor').notNullable().defaultTo(0);
      t.bigInteger('seller_fee_minor').notNullable().defaultTo(0);
      t.bigInteger('total_payable_minor').notNullable();
      t.string('status', 20).notNullable().defaultTo('AWAITING_PAYMENT');
      t.datetime('payment_deadline_at', { precision: 3 });
      t.datetime('shipping_deadline_at', { precision: 3 });
      t.datetime('inspection_deadline_at', { precision: 3 });
      t.bigInteger('purchase_hold_id').unsigned();
      t.bigInteger('deposit_hold_id').unsigned();
      t.json('shipping_address_snapshot');
      t.datetime('completed_at', { precision: 3 });
      t.string('cancel_reason', 255);
      t.integer('version').notNullable().defaultTo(0);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.index(['status', 'payment_deadline_at']);
      t.index(['buyer_id']);
      t.index(['seller_id']);
    });
  }
  if (!(await knex.schema.hasTable('order_events'))) {
    await knex.schema.createTable('order_events', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.string('type', 40).notNullable();
      t.string('from_status', 20);
      t.string('to_status', 20);
      t.bigInteger('actor_id').unsigned();
      t.json('payload');
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['order_id', 'id']);
    });
  }
  if (!(await knex.schema.hasTable('refunds'))) {
    await knex.schema.createTable('refunds', (t) => {
      t.bigIncrements('id');
      t.bigInteger('order_id').unsigned().notNullable().references('id').inTable('orders');
      t.bigInteger('payment_intent_id').unsigned();
      t.bigInteger('amount_minor').notNullable();
      t.string('reason', 255);
      t.string('provider_refund_id', 120);
      t.string('status', 16).notNullable().defaultTo('DONE');
      t.bigInteger('journal_id').unsigned();
      t.bigInteger('created_by').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
  if (!(await knex.schema.hasTable('payouts'))) {
    await knex.schema.createTable('payouts', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users');
      t.bigInteger('amount_minor').notNullable();
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.string('provider', 16).notNullable().defaultTo('SIMULATED');
      t.string('provider_payout_id', 120);
      t.string('status', 16).notNullable().defaultTo('REQUESTED');
      t.bigInteger('journal_id').unsigned();
      t.bigInteger('created_by').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }
};
exports.down = async (knex) => {
  for (const t of ['payouts', 'refunds', 'order_events', 'orders', 'payment_webhook_events', 'payment_intents', 'holds', 'ledger_entries', 'ledger_journals', 'ledger_accounts']) {
    await knex.schema.dropTableIfExists(t);
  }
};
