/** auth support — audit log (hash-chained), MFA secrets and recovery codes. */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('audit_logs'))) {
    await knex.schema.createTable('audit_logs', (t) => {
      t.bigIncrements('id');
      t.bigInteger('actor_user_id').unsigned();
      t.string('actor_role', 40);
      t.string('permission', 80);
      t.string('action', 100).notNullable();
      t.string('entity_type', 80);
      t.string('entity_id', 64);
      t.json('old_value');
      t.json('new_value');
      t.string('reason', 500);
      t.string('ip', 64);
      t.string('user_agent', 400);
      t.string('request_id', 128);
      t.string('prev_hash', 64);
      t.string('hash', 64);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['actor_user_id', 'created_at']);
      t.index(['entity_type', 'entity_id']);
    });
  }

  if (!(await knex.schema.hasTable('mfa_secrets'))) {
    await knex.schema.createTable('mfa_secrets', (t) => {
      t.bigInteger('user_id').unsigned().primary().references('id').inTable('users').onDelete('CASCADE');
      t.string('secret_enc', 512).notNullable();
      t.integer('key_version').notNullable().defaultTo(1);
      t.datetime('enabled_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('mfa_recovery_codes'))) {
    await knex.schema.createTable('mfa_recovery_codes', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('code_hash', 128).notNullable();
      t.datetime('used_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of ['mfa_recovery_codes', 'mfa_secrets', 'audit_logs']) {
    await knex.schema.dropTableIfExists(table);
  }
};
