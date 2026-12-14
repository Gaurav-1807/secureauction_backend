/** auctions — lifecycle, bids, increments, extensions, eligibility, watchlist, events. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('bid_increment_rules'))) {
    await knex.schema.createTable('bid_increment_rules', (t) => {
      t.bigIncrements('id');
      t.string('name', 80).notNullable();
      t.boolean('is_default').notNullable().defaultTo(false);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('bid_increment_tiers'))) {
    await knex.schema.createTable('bid_increment_tiers', (t) => {
      t.bigIncrements('id');
      t.bigInteger('rule_id').unsigned().notNullable().references('id').inTable('bid_increment_rules').onDelete('CASCADE');
      t.bigInteger('from_minor').notNullable();
      t.bigInteger('to_minor');
      t.bigInteger('increment_minor').notNullable();
    });
  }

  if (!(await knex.schema.hasTable('auctions'))) {
    await knex.schema.createTable('auctions', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('CASCADE');
      t.bigInteger('listing_version_id').unsigned().notNullable().references('id').inTable('listing_versions');
      t.bigInteger('seller_id').unsigned().notNullable().references('id').inTable('users');
      t.string('status', 20).notNullable().defaultTo('DRAFT');
      t.string('outcome', 20);
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.bigInteger('start_price_minor').notNullable();
      t.bigInteger('reserve_price_minor');
      t.bigInteger('buy_now_price_minor');
      t.bigInteger('increment_rule_id').unsigned().references('id').inTable('bid_increment_rules');
      t.datetime('start_at', { precision: 3 });
      t.datetime('end_at', { precision: 3 });
      t.datetime('original_end_at', { precision: 3 });
      t.integer('soft_close_window_sec').notNullable().defaultTo(120);
      t.integer('soft_close_extend_sec').notNullable().defaultTo(120);
      t.integer('max_extensions').notNullable().defaultTo(10);
      t.integer('extension_count').notNullable().defaultTo(0);
      t.integer('close_version').notNullable().defaultTo(0);
      t.bigInteger('current_price_minor').notNullable().defaultTo(0);
      t.bigInteger('current_bid_id').unsigned();
      t.integer('bid_count').notNullable().defaultTo(0);
      t.integer('unique_bidders').notNullable().defaultTo(0);
      t.bigInteger('winner_id').unsigned();
      t.bigInteger('winning_bid_id').unsigned();
      t.boolean('is_high_value').notNullable().defaultTo(false);
      t.bigInteger('deposit_required_minor').notNullable().defaultTo(0);
      t.bigInteger('approved_by').unsigned();
      t.datetime('approved_at', { precision: 3 });
      t.datetime('closed_at', { precision: 3 });
      t.string('cancel_reason', 255);
      t.integer('version').notNullable().defaultTo(0);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.index(['status', 'end_at']);
      t.index(['seller_id', 'status']);
    });
    await knex.raw(
      "ALTER TABLE auctions ADD CONSTRAINT chk_auctions_status CHECK (status IN ('DRAFT','PENDING_APPROVAL','SCHEDULED','LIVE','CLOSED','CANCELLED','SUSPENDED','REJECTED'))",
    );
    // One scheduled or live auction per product (partial-index equivalent via a virtual generated column; VIRTUAL avoids a table copy so it works alongside the table's foreign keys).
    await knex.raw(
      "ALTER TABLE auctions " +
        "ADD COLUMN active_product_id BIGINT UNSIGNED GENERATED ALWAYS AS " +
        "(CASE WHEN status IN ('SCHEDULED','LIVE') THEN product_id ELSE NULL END) VIRTUAL, " +
        'ADD UNIQUE INDEX uq_auctions_active_product (active_product_id)',
    );
  }

  if (!(await knex.schema.hasTable('bids'))) {
    await knex.schema.createTable('bids', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('auction_id').unsigned().notNullable().references('id').inTable('auctions').onDelete('CASCADE');
      t.bigInteger('bidder_id').unsigned().notNullable().references('id').inTable('users');
      t.bigInteger('amount_minor').notNullable();
      t.bigInteger('max_amount_minor');
      t.integer('sequence_no').notNullable();
      t.string('status', 20).notNullable().defaultTo('LEADING');
      t.boolean('is_auto').notNullable().defaultTo(false);
      t.string('source', 10).notNullable().defaultTo('WEB');
      t.string('ip', 64);
      t.string('user_agent_hash', 64);
      t.string('idempotency_key', 120);
      t.datetime('placed_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['auction_id', 'sequence_no']);
      t.index(['bidder_id', 'placed_at']);
    });
  }

  if (!(await knex.schema.hasTable('auction_extensions'))) {
    await knex.schema.createTable('auction_extensions', (t) => {
      t.bigIncrements('id');
      t.bigInteger('auction_id').unsigned().notNullable().references('id').inTable('auctions').onDelete('CASCADE');
      t.bigInteger('triggered_by_bid_id').unsigned();
      t.datetime('old_end_at', { precision: 3 });
      t.datetime('new_end_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('bid_eligibility'))) {
    await knex.schema.createTable('bid_eligibility', (t) => {
      t.bigIncrements('id');
      t.bigInteger('auction_id').unsigned().notNullable().references('id').inTable('auctions').onDelete('CASCADE');
      t.bigInteger('buyer_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('required_deposit_minor').notNullable().defaultTo(0);
      t.bigInteger('hold_id').unsigned();
      t.boolean('eligible').notNullable().defaultTo(false);
      t.json('reasons');
      t.datetime('evaluated_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['auction_id', 'buyer_id']);
    });
  }

  if (!(await knex.schema.hasTable('watchlists'))) {
    await knex.schema.createTable('watchlists', (t) => {
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('auction_id').unsigned().notNullable().references('id').inTable('auctions').onDelete('CASCADE');
      t.boolean('notify_ending').notNullable().defaultTo(true);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.primary(['user_id', 'auction_id']);
    });
  }

  if (!(await knex.schema.hasTable('auction_events'))) {
    await knex.schema.createTable('auction_events', (t) => {
      t.bigIncrements('id');
      t.bigInteger('auction_id').unsigned().notNullable().references('id').inTable('auctions').onDelete('CASCADE');
      t.string('type', 40).notNullable();
      t.json('payload');
      t.bigInteger('actor_id').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['auction_id', 'created_at']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of [
    'auction_events',
    'watchlists',
    'bid_eligibility',
    'auction_extensions',
    'bids',
    'auctions',
    'bid_increment_tiers',
    'bid_increment_rules',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
};
