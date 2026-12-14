/** payments — record the provider's payment id on an intent (Razorpay razorpay_payment_id) for reconciliation. */
exports.up = async (knex) => {
  if (!(await knex.schema.hasColumn('payment_intents', 'provider_payment_id'))) {
    await knex.schema.alterTable('payment_intents', (t) => {
      t.string('provider_payment_id', 120).after('provider_intent_id');
    });
  }
};

exports.down = async (knex) => {
  if (await knex.schema.hasColumn('payment_intents', 'provider_payment_id')) {
    await knex.schema.alterTable('payment_intents', (t) => {
      t.dropColumn('provider_payment_id');
    });
  }
};
