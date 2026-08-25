// cart.interface.ts
import { CartSpec } from './spec.interface';

export interface CartItem {
  _id: string;
  _openid: string;
  goodsId: string;        // 商品ID（关联 goods._id）
  spec: CartSpec;         // 已选规格（对象，不再是字符串）
  specText: string;       // 服务端生成的可读规格
  specKey: string;        // 服务端生成的规格幂等键
  quantity: number;       // 数量
  name: string;           // 商品名称快照（服务端生成）
  imageUrl: string;       // 商品图片快照（服务端生成）
  basePriceCents: number; // 基础价，单位分（服务端生成）
  priceCents: number;     // 规格后单价，单位分（服务端生成）
  basePrice: number;      // 元字段，仅供旧客户端兼容
  price: number;          // 元字段，仅供旧客户端兼容
  createdAt: number;      // 创建时间
  updatedAt: number;      // 更新时间
}

// checked 只是页面状态，不得持久化或作为下单依据。
export type CartItemView = CartItem & { checked: boolean };
