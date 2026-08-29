export type ProtectedRole = 'customer' | 'staff' | 'admin';
export type RefundLifecycleStatus = 'NONE' | 'REQUESTED' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'REJECTED';

export interface ApiSuccess<T> { success: true; data: T; }
export interface ApiFailure { success: false; code: string; errMsg: string; }
export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export interface UsageRule {
  type: 'AMOUNT_OFF' | 'PERCENT_OFF';
  scope: 'SUBTOTAL' | 'ITEM';
  amountOffCents?: number;
  discountBps?: number;
  minSubtotalCents: number;
  applicableSizes?: string[];
}

export interface RoleRecord {
  _id: string; _openid: string; role: ProtectedRole;
  source: 'console' | 'protected-service' | 'migration'; version: number;
  createdAt: number; updatedAt: number;
}
