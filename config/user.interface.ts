// user.interface.ts
export interface User {
  _id: string;
  _openid: string;
  createdAt: number;     // 创建时间
  updatedAt: number;     // 更新时间
  isVIP: boolean;        // 是否VIP会员
  nickName: string;      // 昵称
  scores: number;        // 积分余额
  phone?: string;        // 联系电话（可选）
  avatarUrl?: string;    // 头像URL（可选）
  memberStatus?: 'NONE' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
  memberOpenedAt?: number;
  pointsDebt?: number;
  /** 受保护服务端字段；公开客户端不得写入，运行时权限优先读取 roles 集合。 */
  role?: 'customer' | 'admin' | 'super_admin';
}

export interface AccountDeactivationRequest {
  _id: string;
  _openid: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';
  requestedAt: number;
  updatedAt: number;
}
