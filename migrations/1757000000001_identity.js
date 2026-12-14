/**
 * identity — users, access control, sessions, tokens.
 * One logical concern per migration; guard with hasTable so a re-run is safe.
 */
exports.up = async (knex) => {
  const now = knex.raw('CURRENT_TIMESTAMP(3)');
  const onUpdate = knex.raw('CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');

  if (!(await knex.schema.hasTable('roles'))) {
    await knex.schema.createTable('roles', (t) => {
      t.bigIncrements('id');
      t.string('name', 40).notNullable().unique();
      t.string('description', 255);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('permissions'))) {
    await knex.schema.createTable('permissions', (t) => {
      t.bigIncrements('id');
      t.string('key', 80).notNullable().unique();
      t.string('description', 255);
    });
  }

  if (!(await knex.schema.hasTable('users'))) {
    await knex.schema.createTable('users', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.string('email', 190).notNullable().unique();
      t.datetime('email_verified_at', { precision: 3 });
      t.string('phone_e164', 20).unique();
      t.datetime('phone_verified_at', { precision: 3 });
      t.string('password_hash', 255);
      t.datetime('password_updated_at', { precision: 3 });
      t.string('status', 20).notNullable().defaultTo('PENDING');
      t.tinyint('trust_level').notNullable().defaultTo(0);
      t.decimal('risk_score', 5, 2).notNullable().defaultTo(0);
      t.decimal('reputation_score', 5, 2).notNullable().defaultTo(0);
      t.boolean('mfa_enabled').notNullable().defaultTo(false);
      t.string('locale', 10).notNullable().defaultTo('en-IN');
      t.string('timezone', 40).notNullable().defaultTo('Asia/Kolkata');
      t.datetime('last_login_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
      t.datetime('deleted_at', { precision: 3 });
      t.index(['status']);
    });
    await knex.raw(
      "ALTER TABLE users ADD CONSTRAINT chk_users_status CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','BLOCKED','DELETED'))",
    );
  }

  if (!(await knex.schema.hasTable('user_profiles'))) {
    await knex.schema.createTable('user_profiles', (t) => {
      t.bigInteger('user_id').unsigned().primary().references('id').inTable('users').onDelete('CASCADE');
      t.string('display_name', 120);
      t.string('legal_name_enc', 512);
      t.string('avatar_key', 500);
      t.text('bio');
      t.integer('key_version').notNullable().defaultTo(1);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.datetime('updated_at', { precision: 3 }).notNullable().defaultTo(onUpdate);
    });
  }

  if (!(await knex.schema.hasTable('role_permissions'))) {
    await knex.schema.createTable('role_permissions', (t) => {
      t.bigInteger('role_id').unsigned().notNullable().references('id').inTable('roles').onDelete('CASCADE');
      t.bigInteger('permission_id').unsigned().notNullable().references('id').inTable('permissions').onDelete('CASCADE');
      t.primary(['role_id', 'permission_id']);
    });
  }

  if (!(await knex.schema.hasTable('user_roles'))) {
    await knex.schema.createTable('user_roles', (t) => {
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.bigInteger('role_id').unsigned().notNullable().references('id').inTable('roles').onDelete('CASCADE');
      t.bigInteger('granted_by').unsigned();
      t.datetime('granted_at', { precision: 3 }).notNullable().defaultTo(now);
      t.primary(['user_id', 'role_id']);
    });
  }

  if (!(await knex.schema.hasTable('sessions'))) {
    await knex.schema.createTable('sessions', (t) => {
      t.bigIncrements('id');
      t.string('public_id', 26).notNullable().unique();
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('refresh_token_hash', 128).notNullable().unique();
      t.string('family_id', 40).notNullable();
      t.string('device_label', 200);
      t.string('ip', 64);
      t.string('user_agent', 400);
      t.datetime('last_used_at', { precision: 3 });
      t.datetime('expires_at', { precision: 3 }).notNullable();
      t.datetime('revoked_at', { precision: 3 });
      t.string('revoked_reason', 120);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['user_id', 'revoked_at']);
    });
  }

  if (!(await knex.schema.hasTable('email_tokens'))) {
    await knex.schema.createTable('email_tokens', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('token_hash', 128).notNullable().unique();
      t.string('purpose', 20).notNullable();
      t.string('new_email', 190);
      t.datetime('expires_at', { precision: 3 }).notNullable();
      t.datetime('consumed_at', { precision: 3 });
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
    });
  }

  if (!(await knex.schema.hasTable('otp_challenges'))) {
    await knex.schema.createTable('otp_challenges', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned().references('id').inTable('users').onDelete('CASCADE');
      t.string('channel', 10).notNullable();
      t.string('destination_hash', 128).notNullable();
      t.string('code_hash', 128).notNullable();
      t.string('purpose', 20).notNullable();
      t.integer('attempts').notNullable().defaultTo(0);
      t.integer('max_attempts').notNullable().defaultTo(5);
      t.datetime('expires_at', { precision: 3 }).notNullable();
      t.datetime('consumed_at', { precision: 3 });
      t.string('ip', 64);
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.index(['destination_hash', 'created_at']);
    });
  }

  if (!(await knex.schema.hasTable('idempotency_keys'))) {
    await knex.schema.createTable('idempotency_keys', (t) => {
      t.bigIncrements('id');
      t.bigInteger('user_id').unsigned();
      t.string('key', 120).notNullable();
      t.string('route', 200).notNullable();
      t.string('request_hash', 128).notNullable();
      t.integer('response_status');
      t.json('response_body');
      t.datetime('created_at', { precision: 3 }).notNullable().defaultTo(now);
      t.unique(['user_id', 'key']);
    });
  }
};

exports.down = async (knex) => {
  for (const table of [
    'idempotency_keys',
    'otp_challenges',
    'email_tokens',
    'sessions',
    'user_roles',
    'role_permissions',
    'user_profiles',
    'users',
    'permissions',
    'roles',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
};
