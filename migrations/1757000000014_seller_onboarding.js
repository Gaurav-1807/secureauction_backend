/** seller onboarding — structured business profile (GST/PAN verified) + supporting documents. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('seller_profiles'))) {
    await knex.schema.createTable('seller_profiles', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
      // Public storefront identity
      t.string('display_name', 120).notNullable(); // public store name
      t.string('legal_name', 200).notNullable();   // registered legal/business name
      t.string('business_type', 24).notNullable();
      // Statutory identifiers (India)
      t.string('gstin', 15);                        // null allowed only for INDIVIDUAL/unregistered
      t.string('gst_legal_name', 200);              // legal name returned by the GST registry
      t.string('gst_trade_name', 200);
      t.string('gst_status', 24);                   // e.g. Active / Cancelled (from provider)
      t.string('gst_state_code', 2);
      t.datetime('gst_verified_at', { precision: 3 });
      t.string('pan_masked', 20);                   // e.g. ABCDE••••F
      t.string('pan_enc', 512);                     // AES-GCM encrypted PAN
      t.integer('key_version').notNullable().defaultTo(1);
      // Registered/principal place of business
      t.string('address_line1', 200);
      t.string('address_line2', 200);
      t.string('city', 100);
      t.string('state', 100);
      t.string('postal_code', 12);
      t.string('country', 2).notNullable().defaultTo('IN');
      // Business contact
      t.string('contact_email', 190);
      t.string('contact_phone', 20);
      // Review lifecycle
      t.string('status', 24).notNullable().defaultTo('DRAFT');
      t.datetime('submitted_at', { precision: 3 });
      t.bigInteger('reviewed_by').unsigned();
      t.datetime('reviewed_at', { precision: 3 });
      t.string('decision_reason', 500);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.index(['status']);
      t.index(['gstin']);
    });
    await knex.raw(
      "ALTER TABLE seller_profiles ADD CONSTRAINT chk_seller_status CHECK (status IN ('DRAFT','PENDING_REVIEW','APPROVED','REJECTED','SUSPENDED'))",
    );
    await knex.raw(
      "ALTER TABLE seller_profiles ADD CONSTRAINT chk_seller_business_type CHECK (business_type IN ('INDIVIDUAL','SOLE_PROPRIETOR','PARTNERSHIP','LLP','PRIVATE_LIMITED','PUBLIC_LIMITED','HUF','TRUST_SOCIETY'))",
    );
  }

  if (!(await knex.schema.hasTable('seller_documents'))) {
    await knex.schema.createTable('seller_documents', (t) => {
      t.bigIncrements('id');
      t.bigInteger('seller_profile_id').unsigned().notNullable().references('id').inTable('seller_profiles').onDelete('CASCADE');
      t.string('doc_type', 32).notNullable(); // GST_CERTIFICATE / PAN_CARD / ADDRESS_PROOF / INCORPORATION
      t.string('storage_key', 300).notNullable();
      t.string('mime', 100).notNullable();
      t.integer('size').notNullable();
      t.string('sha256', 64);
      t.string('scan_status', 16).notNullable().defaultTo('PENDING');
      t.datetime('uploaded_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('purged_at', { precision: 3 });
      t.index(['seller_profile_id']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of ['seller_documents', 'seller_profiles']) {
    await knex.schema.dropTableIfExists(table);
  }
};
