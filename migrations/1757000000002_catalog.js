/** catalog — categories, products, immutable listing versions, images. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('categories'))) {
    await knex.schema.createTable('categories', (t) => {
      t.bigIncrements('id');
      t.bigInteger('parent_id').unsigned().references('id').inTable('categories').onDelete('SET NULL');
      t.string('slug', 120).notNullable().unique();
      t.string('name', 100).notNullable();
      t.text('description');
      t.string('status', 12).notNullable().defaultTo('ACTIVE');
      t.integer('sort_order').notNullable().defaultTo(0);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
    });
  }

  if (!(await knex.schema.hasTable('products'))) {
    await knex.schema.createTable('products', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('seller_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('category_id').unsigned().references('id').inTable('categories').onDelete('SET NULL');
      t.string('status', 16).notNullable().defaultTo('DRAFT');
      t.bigInteger('current_version_id').unsigned();
      t.bigInteger('approved_version_id').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.datetime('deleted_at', { precision: 3 });
      t.index(['seller_id', 'status']);
    });
    await knex.raw(
      "ALTER TABLE products ADD CONSTRAINT chk_products_status CHECK (status IN ('DRAFT','PENDING_REVIEW','APPROVED','REJECTED','ARCHIVED'))",
    );
  }

  if (!(await knex.schema.hasTable('listing_versions'))) {
    await knex.schema.createTable('listing_versions', (t) => {
      t.bigIncrements('id');
      t.bigInteger('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('CASCADE');
      t.integer('version_no').notNullable();
      t.string('title', 200).notNullable();
      t.text('description').notNullable();
      t.string('condition', 16).notNullable().defaultTo('USED');
      t.bigInteger('estimated_value_minor').notNullable().defaultTo(0);
      t.string('currency', 3).notNullable().defaultTo('INR');
      t.json('attributes');
      t.json('image_keys');
      t.string('review_status', 16).notNullable().defaultTo('DRAFT');
      t.bigInteger('reviewed_by').unsigned();
      t.datetime('reviewed_at', { precision: 3 });
      t.text('review_notes');
      t.datetime('submitted_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['product_id', 'version_no']);
    });
    await knex.raw('ALTER TABLE listing_versions ADD FULLTEXT INDEX ftx_listing (title, description)');
  }

  if (!(await knex.schema.hasTable('product_images'))) {
    await knex.schema.createTable('product_images', (t) => {
      t.bigIncrements('id');
      t.bigInteger('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('CASCADE');
      t.string('storage_key', 500).notNullable();
      t.json('variants');
      t.integer('width');
      t.integer('height');
      t.string('sha256', 64);
      t.boolean('is_primary').notNullable().defaultTo(false);
      t.integer('sort_order').notNullable().defaultTo(0);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['product_id']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of ['product_images', 'listing_versions', 'products', 'categories']) {
    await knex.schema.dropTableIfExists(table);
  }
};
