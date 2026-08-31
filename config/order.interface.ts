import { CartSpec } from './spec.interface';

export type FulfillmentType = 'STORE_PICKUP' | 'DELIVERY';
export type OrderStatus = 'PENDING_PAY' | 'PAID' | 'BAKING' | 'READY_FOR_PICKUP' | 'SHIPPING' | 'FINISHED' | 'CANCELLED' | 'REFUND_REQUESTED';
export type RefundStatus = 'NONE' | 'REQUESTED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';
export type RefundAggregateStatus = Exclude<RefundStatus, 'NONE'>;

export interface OrderItem { goodsId: string; name: string; spec: CartSpec; specText: string; unitPriceCents: number; unitPrice: number; quantity: number; imageUrl?: string; }
export interface Coordinates { latitude: number; longitude: number; }
export interface AddressSnapshot { name: string; phone: string; province: string; city: string; district: string; street: string; detail: string; coordinates?: Coordinates | null; }
export interface StoreSnapshot { name: string; address: string; timezone: 'Asia/Shanghai'; configVersion: string; coordinates: Coordinates | null; }
export interface ScheduleSlot { id: string; startAt: number; endAt: number; timezone: 'Asia/Shanghai'; label: string; }
export interface StatusHistoryItem { from: OrderStatus | null; to: OrderStatus; at: number; source: 'customer' | 'system' | 'scheduler' | 'admin-test' | 'payment-query' | 'payment-notify'; eventId: string; }
export interface RouteSnapshot { distanceMeters: number; roundedKilometers: number; deliveryFeeCents: number; provider: 'test-fixture' | 'tencent'; mode: 'DRIVING'; testMode: boolean; }
export interface RefundHistoryItem {
  from: RefundStatus; to: RefundAggregateStatus; action: string; actorHash: string; requestId: string | null;
  resultCode: string; providerStatus: string | null; evidenceHash: string; createdAt: number;
}
export interface Refund {
  _id: string; _openid: string; orderId: string; paymentAttemptId: string; outTradeNo: string; transactionId: string; mchId: string;
  outRefundNo?: string | null; providerRefundId?: string | null; providerStatus?: string | null; adapterMode: 'test' | 'production';
  amountCents: number; totalCents: number; currency: 'CNY'; status: RefundAggregateStatus; version: number; manualReview: boolean;
  requestId: string; requestPayloadHash: string; requestReason?: string | null; requestedAt: number; reviewerActorHash?: string; reviewerRole?: 'staff' | 'admin';
  reviewedAt?: number; rejectReason?: string; safeRejectReason?: string; submittedAt?: number; succeededAt?: number; successTime?: string;
  failedAt?: number; lastQueriedAt?: number; errorCategory?: 'PROVIDER_REJECTED' | 'PROVIDER_TERMINAL' | 'FACT_MISMATCH' | null;
  history: RefundHistoryItem[]; createdAt: number; updatedAt: number;
}

export interface Order {
  _id: string; _openid: string; requestId: string; items: OrderItem[];
  subtotalCents: number; discountCents: number; deliveryFeeCents: number; totalPriceCents: number; totalPrice: number;
  fulfillmentType: FulfillmentType; storeSnapshot: StoreSnapshot; addressSnapshot: AddressSnapshot | null;
  scheduleSlot: ScheduleSlot; routeSnapshot: RouteSnapshot | null; paymentMode: 'disabled' | 'test' | 'production'; notificationMode: 'test';
  status: OrderStatus; refundStatus: RefundStatus; fulfillmentPaused: boolean; statusHistory: StatusHistoryItem[]; version: number; expiresAt: number;
  benefitSnapshot?: Record<string, unknown> | null; paymentAttemptId?: string; paymentTransactionId?: string; refundId?: string | null;
  createdAt: number; updatedAt: number; paidAt?: number; cancelledAt?: number; finishedAt?: number;
}
