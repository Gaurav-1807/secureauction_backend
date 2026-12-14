/** verification & trust — KYC requests/documents, trust history, restrictions, PII access log, settings, files. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('verification_requests'))) {
    await knex.schema.createTable('verification_requests', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('type', 20).notNullable();
      t.string('status', 24).notNullable().defaultTo('DRAFT');
      t.string('provider', 40).notNullable().defaultTo('MOCK');
      t.string('provider_ref', 120);
      t.datetime('submitted_at', { precision: 3 });
      t.bigInteger('reviewed_by').unsigned();
      t.datetime('reviewed_at', { precision: 3 });
      t.string('decision_reason', 500);
      t.datetime('expires_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.index(['status', 'type']);
      t.index(['user_id']);
    });
    await knex.raw(
      "ALTER TABLE verification_requests ADD CONSTRAINT chk_vr_status CHECK (status IN ('DRAFT','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','RESUBMIT_REQUESTED','EXPIRED'))",
    );
  }

  if (!(await knex.schema.hasTable('files'))) {
    await knex.schema.createTable('files', (t) => {
      t.bigIncrements('id');
      t.string('storage_key', 300).notNullable().unique();
      t.bigInteger('owner_id').unsigned();
      t.string('purpose', 40).notNullable();
      t.string('mime', 100).notNullable();
      t.integer('size').notNullable();
      t.string('sha256', 64);
      t.string('scan_status', 16).notNullable().defaultTo('PENDING');
      t.boolean('is_public').notNullable().defaultTo(false);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('kyc_documents'))) {
    await knex.schema.createTable('kyc_documents', (t) => {
      t.bigIncrements('id');
      t.bigInteger('verification_request_id').unsigned().notNullable().references('id').inTable('verification_requests').onDelete('CASCADE');
      t.string('doc_type', 32).notNullable();
      t.string('storage_key', 300).notNullable();
      t.string('mime', 100).notNullable();
      t.integer('size').notNullable();
      t.string('sha256', 64);
      t.string('number_masked', 40);
      t.string('number_enc', 512);
      t.integer('key_version').notNullable().defaultTo(1);
      t.string('scan_status', 16).notNullable().defaultTo('PENDING');
      t.datetime('uploaded_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('purged_at', { precision: 3 });
      t.index(['verification_request_id']);
    });
  }

  if (!(await knex.schema.hasTable('trust_level_history'))) {
    await knex.schema.createTable('trust_level_history', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.tinyint('from_level').notNullable();
      t.tinyint('to_level').notNullable();
      t.string('reason', 255);
      t.bigInteger('changed_by').unsigned();
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id']);
    });
  }

  if (!(await knex.schema.hasTable('account_restrictions'))) {
    await knex.schema.createTable('account_restrictions', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('type', 24).notNullable();
      t.string('reason', 500).notNullable();
      t.string('evidence_ref', 255);
      t.datetime('starts_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('ends_at', { precision: 3 });
      t.bigInteger('created_by').unsigned();
      t.bigInteger('lifted_by').unsigned();
      t.datetime('lifted_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id']);
    });
    await knex.raw(
      "ALTER TABLE account_restrictions ADD CONSTRAINT chk_restriction_type CHECK (type IN ('NO_BID','NO_SELL','NO_HIGH_VALUE','NO_PAYOUT','FULL_SUSPENSION'))",
    );
  }

  if (!(await knex.schema.hasTable('pii_access_logs'))) {
    await knex.schema.createTable('pii_access_logs', (t) => {
      t.bigIncrements('id');
      t.bigInteger('actor_user_id').unsigned();
      t.bigInteger('subject_user_id').unsigned();
      t.string('field', 80).notNullable();
      t.string('reason', 255);
      t.string('request_id', 128);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['subject_user_id', 'created_at']);
    });
  }

  if (!(await knex.schema.hasTable('system_settings'))) {
    await knex.schema.createTable('system_settings', (t) => {
      t.string('key', 100).primary();
      t.json('value').notNullable();
      t.string('value_type', 20).notNullable().defaultTo('json');
      t.string('description', 500);
      t.bigInteger('updated_by').unsigned();
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
    });
  }

  if (!(await knex.schema.hasTable('system_settings_history'))) {
    await knex.schema.createTable('system_settings_history', (t) => {
      t.bigIncrements('id');
      t.string('key', 100).notNullable();
      t.json('old_value');
      t.json('new_value');
      t.bigInteger('changed_by').unsigned();
      t.string('reason', 500);
      t.datetime('changed_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['key', 'changed_at']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of [
    'system_settings_history', 'system_settings', 'pii_access_logs', 'account_restrictions',
    'trust_level_history', 'kyc_documents', 'files', 'verification_requests',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
};
