import { db, closeDatabaseConnection } from '../config/database';
import { logger } from '../config/logger';

const ROLES = ['BUYER', 'SELLER', 'SUPER_ADMIN', 'COMPLIANCE', 'TRUST_SAFETY', 'FINANCE', 'SUPPORT'];
const PERMISSIONS = [
  'verification:review', 'listing:review', 'auction:manage', 'bid:cancel', 'order:manage',
  'default:decide', 'dispute:resolve', 'risk:review', 'risk:configure', 'user:restrict',
  'user:manage', 'ledger:view', 'ledger:adjust', 'payout:approve', 'settings:write',
  'audit:read', 'report:export', 'admin:dashboard',
];

async function main() {
  for (const name of ROLES) {
    await db('roles').insert({ name }).onConflict('name').ignore();
  }
  for (const key of PERMISSIONS) {
    await db('permissions').insert({ key }).onConflict('key').ignore();
  }
  logger.info('[seed] roles and permissions seeded', { roles: ROLES.length, permissions: PERMISSIONS.length });
  const settings = [
    ['auction.high_value_threshold_minor', 10000000, 'Auctions at or above this value (paise) require enhanced seller verification'],
    ['deposit.default_percent', 5, 'Default security-deposit percentage for high-value auctions'],
    ['trust.capabilities', { L1: ['WATCH', 'BID_STANDARD'], L2: ['SELL_STANDARD', 'BID_HIGH_VALUE'], L3: ['PAYOUT'], L4: ['SELL_HIGH_VALUE'] }, 'Capabilities unlocked at each trust level'],
    ['order.deadlines', { paymentHours: 48, shippingDays: 5, inspectionDays: 3, sellerResponseDays: 3 }, 'Default order lifecycle deadlines'],
    ['fee.seller_bps', 500, 'Seller fee in basis points (500 = 5%)'],
    ['fee.buyer_bps', 0, 'Buyer fee in basis points'],
  ];
  for (const [key, value, description] of settings) {
    await db('system_settings').insert({ key, value: JSON.stringify(value), description }).onConflict('key').ignore();
  }
  logger.info('[seed] system settings seeded', { settings: settings.length });

  const categories = [
    ['cameras', 'Cameras'], ['watches', 'Watches'], ['jewellery', 'Jewellery'],
    ['art', 'Art'], ['collectibles', 'Collectibles'], ['electronics', 'Electronics'],
  ];
  for (const [slug, name] of categories) {
    await db('categories').insert({ slug, name, status: 'ACTIVE' }).onConflict('slug').ignore();
  }
  const existingRule = await db('bid_increment_rules').where({ is_default: true }).first();
  if (!existingRule) {
    const ruleId = await db('bid_increment_rules').insert({ name: 'Default increments', is_default: true }).then((r) => r[0]);
    const tiers = [
      [0, 100000, 5000], [100000, 1000000, 10000], [1000000, 10000000, 50000], [10000000, null, 100000],
    ];
    await db('bid_increment_tiers').insert(tiers.map(([f, t, inc]) => ({ rule_id: ruleId, from_minor: f, to_minor: t, increment_minor: inc })));
  }
  logger.info('[seed] categories + bid increments seeded', { categories: categories.length });

  const riskRules = [
    ['contact_unverified', 'Email or phone not verified', 10, 30, 'LOW'],
    ['payment_default', 'Buyer defaulted on payment', 20, 180, 'HIGH'],
    ['seller_non_delivery', 'Seller failed to deliver', 25, 180, 'HIGH'],
    ['unresolved_complaints', 'Multiple unresolved complaints', 15, 90, 'MEDIUM'],
    ['suspicious_bidding', 'Suspicious rapid bidding pattern', 20, 30, 'MEDIUM'],
    ['new_account_high_value', 'New account on a high-value auction', 10, 14, 'LOW'],
  ];
  for (const [key, description, weight, decay_days, severity] of riskRules) {
    await db('risk_rules').insert({ key, description, weight, decay_days, severity }).onConflict('key').ignore();
  }
  logger.info('[seed] risk rules seeded', { rules: riskRules.length });

  for (const [type, version, content] of [['TERMS', 1, 'Terms of use v1'], ['PRIVACY', 1, 'Privacy policy v1'], ['AUCTION_RULES', 1, 'Auction rules v1'], ['DEPOSIT_TERMS', 1, 'Deposit terms v1']]) {
    await db('policy_documents').insert({ type, version, content_md: content }).onConflict(['type', 'version']).ignore();
  }
  await db('system_settings').insert({ key: 'retention.kyc_days', value: JSON.stringify(180), description: 'Days to retain KYC document bytes after decision' }).onConflict('key').ignore();
  logger.info('[seed] policies + retention settings seeded');




  await closeDatabaseConnection();
}
main().catch(async (e) => {
  logger.error('[seed] failed', { error: e instanceof Error ? e.message : String(e) });
  await closeDatabaseConnection();
  process.exit(1);
});
