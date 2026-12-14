import { ApiError } from '../common/problem';

export type AuctionStatus =
  | 'DRAFT' | 'PENDING_APPROVAL' | 'SCHEDULED' | 'LIVE' | 'CLOSED' | 'CANCELLED' | 'SUSPENDED' | 'REJECTED';

const AUCTION_TRANSITIONS: Record<AuctionStatus, AuctionStatus[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['SCHEDULED', 'REJECTED', 'CANCELLED'],
  SCHEDULED: ['LIVE', 'CANCELLED', 'SUSPENDED'],
  LIVE: ['CLOSED', 'SUSPENDED'],
  SUSPENDED: ['CANCELLED'],
  CLOSED: [],
  CANCELLED: [],
  REJECTED: [],
};

export function canTransition(from: AuctionStatus, to: AuctionStatus): boolean {
  return AUCTION_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertAuctionTransition(from: AuctionStatus, to: AuctionStatus): void {
  if (!canTransition(from, to)) {
    throw ApiError.badRequest('INVALID_TRANSITION', `Cannot move auction from ${from} to ${to}`);
  }
}

export type AuctionOutcome = 'SOLD' | 'UNSOLD_NO_BIDS' | 'UNSOLD_RESERVE';

export type OrderStatus =
  | 'AWAITING_PAYMENT' | 'PAID_HELD' | 'SHIPPED' | 'DELIVERED' | 'INSPECTION'
  | 'COMPLETED' | 'DISPUTED' | 'DEFAULT_REVIEW' | 'CANCELLED' | 'REFUNDED';

const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  AWAITING_PAYMENT: ['PAID_HELD', 'DEFAULT_REVIEW', 'CANCELLED'],
  PAID_HELD: ['SHIPPED', 'DISPUTED', 'REFUNDED', 'CANCELLED'],
  SHIPPED: ['DELIVERED', 'INSPECTION', 'DISPUTED'],
  DELIVERED: ['INSPECTION', 'DISPUTED'],
  INSPECTION: ['COMPLETED', 'DISPUTED', 'REFUNDED'],
  DEFAULT_REVIEW: ['AWAITING_PAYMENT', 'CANCELLED'],
  COMPLETED: [],
  DISPUTED: ['REFUNDED', 'COMPLETED', 'INSPECTION'],
  CANCELLED: [],
  REFUNDED: [],
};

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!(ORDER_TRANSITIONS[from]?.includes(to) ?? false)) {
    throw ApiError.badRequest('INVALID_TRANSITION', `Cannot move order from ${from} to ${to}`);
  }
}
