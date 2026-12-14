import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';
import { env } from './env';
import * as A from '../validators/auth.validators';
import * as V from '../validators/verification.validators';
import * as C from '../validators/catalog.validators';
import * as B from '../validators/bid.validators';
import * as W from '../validators/wallet.validators';
import * as F from '../validators/fulfilment.validators';
import * as D from '../validators/dispute.validators';
import * as R from '../validators/reputation.validators';
import * as S from '../validators/seller.validators';

const schemas: Record<string, ZodTypeAny> = {
  Register: A.registerSchema, Login: A.loginSchema, VerifyEmail: A.verifyEmailSchema, ForgotPassword: A.forgotSchema, ResetPassword: A.resetSchema,
  VerificationRequest: V.createRequestSchema, VerificationReview: V.reviewSchema, Restriction: V.restrictionSchema,
  CreateProduct: C.createProductSchema, CreateAuction: C.createAuctionSchema, ReviewListing: C.reviewListingSchema,
  PlaceBid: B.placeBidSchema, Amount: W.amountSchema, Shipment: F.shipmentSchema, OpenDispute: D.openDisputeSchema,
  ResolveDispute: D.resolveSchema, Review: R.reviewSchema,
  BusinessDetails: S.businessDetailsSchema, ReviewSeller: S.reviewSellerSchema,
};

function comp(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(schemas)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const js = zodToJsonSchema(schema as any, { target: 'openApi3' }) as Record<string, unknown>;
    delete js.$schema;
    out[name] = js;
  }
  return out;
}

type Ep = [method: string, path: string, tag: string, summary: string, reqRef?: string, auth?: boolean];
const ENDPOINTS: Ep[] = [
  ['post', '/auth/register', 'Auth', 'Register a new account', 'Register'],
  ['post', '/auth/login', 'Auth', 'Log in', 'Login'],
  ['post', '/auth/verify-email', 'Auth', 'Verify email', 'VerifyEmail'],
  ['post', '/auth/refresh', 'Auth', 'Rotate the refresh token'],
  ['post', '/auth/logout', 'Auth', 'Log out'],
  ['post', '/auth/password/forgot', 'Auth', 'Request a password reset', 'ForgotPassword'],
  ['post', '/auth/password/reset', 'Auth', 'Reset the password', 'ResetPassword'],
  ['get', '/me', 'Account', 'Current profile', undefined, true],
  ['get', '/me/wallet', 'Wallet', 'Wallet balances and journal', undefined, true],
  ['get', '/me/verification', 'Verification', 'Trust level and verification status', undefined, true],
  ['post', '/verification/requests', 'Verification', 'Start a verification request', 'VerificationRequest', true],
  ['post', '/verification/requests/{id}/submit', 'Verification', 'Submit for review', undefined, true],
  ['get', '/categories', 'Catalog', 'List categories'],
  ['get', '/products/{id}', 'Catalog', 'Product detail'],
  ['get', '/seller/onboarding', 'Seller', 'My seller application', undefined, true],
  ['post', '/seller/onboarding', 'Seller', 'Save business details', 'BusinessDetails', true],
  ['post', '/seller/onboarding/submit', 'Seller', 'Submit the seller application for review', undefined, true],
  ['post', '/seller/products', 'Seller', 'Create a product', 'CreateProduct', true],
  ['post', '/seller/auctions', 'Seller', 'Create an auction', 'CreateAuction', true],
  ['get', '/auctions', 'Auctions', 'Browse auctions'],
  ['get', '/auctions/{id}', 'Auctions', 'Auction detail'],
  ['get', '/search', 'Auctions', 'Full-text search'],
  ['post', '/auctions/{id}/bids', 'Bidding', 'Place a bid', 'PlaceBid', true],
  ['post', '/auctions/{id}/deposit', 'Bidding', 'Place a security deposit', undefined, true],
  ['get', '/auctions/{id}/eligibility', 'Bidding', 'Bidding eligibility', undefined, true],
  ['put', '/auctions/{id}/watch', 'Bidding', 'Add to watchlist', undefined, true],
  ['post', '/wallet/topup', 'Wallet', 'Start a wallet top-up (instant for SIMULATED, Razorpay order for RAZORPAY)', 'Amount', true],
  ['post', '/wallet/topup/verify', 'Wallet', 'Confirm a Razorpay top-up (verify checkout signature, credit wallet)', undefined, true],
  ['post', '/wallet/withdraw', 'Wallet', 'Withdraw funds', 'Amount', true],
  ['get', '/orders', 'Orders', 'My orders', undefined, true],
  ['get', '/orders/{id}', 'Orders', 'Order detail', undefined, true],
  ['post', '/orders/{id}/pay', 'Orders', 'Pay for an order', undefined, true],
  ['post', '/orders/{id}/shipments', 'Orders', 'Add a shipment', 'Shipment', true],
  ['post', '/orders/{id}/confirm-delivery', 'Orders', 'Confirm delivery', undefined, true],
  ['post', '/orders/{id}/accept', 'Orders', 'Accept the item', undefined, true],
  ['post', '/orders/{id}/disputes', 'Disputes', 'Open a dispute', 'OpenDispute', true],
  ['post', '/orders/{id}/reviews', 'Reputation', 'Review the counterpart', 'Review', true],
  ['get', '/disputes/{id}', 'Disputes', 'Dispute detail', undefined, true],
  ['get', '/users/{id}/public', 'Reputation', 'Public profile'],
  ['get', '/notifications', 'Notifications', 'List notifications', undefined, true],
  ['get', '/admin/dashboard', 'Admin', 'Dashboard KPIs', undefined, true],
  ['patch', '/admin/verifications/{id}', 'Admin', 'Review a verification', 'VerificationReview', true],
  ['get', '/admin/seller-applications', 'Admin', 'List seller applications', undefined, true],
  ['patch', '/admin/seller-applications/{id}', 'Admin', 'Approve or reject a seller application', 'ReviewSeller', true],
  ['patch', '/admin/listings/{id}', 'Admin', 'Review a listing', 'ReviewListing', true],
  ['patch', '/admin/disputes/{id}/resolve', 'Admin', 'Resolve a dispute', 'ResolveDispute', true],
  ['patch', '/admin/orders/{id}/release', 'Admin', 'Release escrow to the seller', undefined, true],
  ['post', '/payments/webhooks/{provider}', 'Payments', 'Provider webhook'],
];

export function buildOpenApi(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, tag, summary, reqRef, auth] of ENDPOINTS) {
    paths[path] ??= {};
    const op: Record<string, unknown> = {
      tags: [tag], summary,
      ...(auth ? { security: [{ cookieAuth: [] }] } : {}),
      ...(path.includes('{') ? { parameters: path.match(/\{(\w+)\}/g)!.map((m) => ({ name: m.slice(1, -1), in: 'path', required: true, schema: { type: 'string' } })) } : {}),
      ...(reqRef ? { requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${reqRef}` } } } } } : {}),
      responses: { '200': { description: 'OK' }, '201': { description: 'Created' }, '400': { description: 'Problem', content: { 'application/problem+json': {} } } },
    };
    paths[path]![method] = op;
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Secure Auction API', version: 'v1', description: 'Secure Online Auction & Trust Management Platform' },
    servers: [{ url: `${env.API_URL}/api/v1` }],
    components: { securitySchemes: { cookieAuth: { type: 'apiKey', in: 'cookie', name: 'sa_at' } }, schemas: comp() },
    paths,
  };
}
