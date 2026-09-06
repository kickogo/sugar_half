// goods.interface.ts
import { SpecConfig } from './spec.interface';

export interface Goods {
  _id: string;
  name: string;           // 商品名称
  price: number;          // 基础价格
  priceCents: number;     // 基础价格（分，主合同）
  imageUrl: string;       // 商品图片（云存储ID）
  detailImageUrls?: string[]; // 最多两张详情图；旧数据可缺失
  status: number;         // 1=上架 0=下架
  isRecommend: boolean;   // 是否推荐
  buyCount: number;       // 购买次数
  category: string;       // 分类ID
  desc: string;           // 商品描述（由 tag 重命名而来）
  searchText: string;     // 服务端维护的名称+描述搜索文本
  specConfig: SpecConfig; // 规格配置（从数据库读取，不再硬编码前端）
  version?: number;       // 管理内容版本；旧数据缺失按 0 读取
  createdAt: number;      // 创建时间
  updatedAt: number;      // 更新时间
}
