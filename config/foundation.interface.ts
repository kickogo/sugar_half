export type ProtectedRole = 'customer' | 'admin' | 'super_admin';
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

export type NoticeStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type LicenseStatus = 'DRAFT' | 'PENDING' | 'PUBLISHED' | 'REJECTED';
export interface NoticeSection { title: string; paragraphs: string[]; }
export interface NoticeRecord {
  _id: string; title: string; version: string; sections: NoticeSection[]; status: NoticeStatus;
  createdBy: string; updatedBy: string; publishedBy?: string; createdAt: number; updatedAt: number; publishedAt?: number;
}
export interface LicenseRecord {
  _id: string; subjectName: string; licenseName: string; imageFileId: `cloud://${string}`; status: LicenseStatus;
  reviewRemark?: string; createdBy: string; updatedBy: string; reviewedBy?: string;
  createdAt: number; updatedAt: number; reviewedAt?: number; publishedAt?: number;
}
export interface PublicConfigContent { customerServicePhone?: string; businessHours?: string; }
