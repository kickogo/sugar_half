# 设计
在 backend/club 下实现独立候选模块，构建前核对现有 PostgreSQL 基线，使用同一套云函数、身份和数据库适配器。保留原始快照和旧会员资产。以 MP_CLUB_ENABLED=true 显式启用，未启用时保留原流程。预览只使用虚构资料。

## 服务契约
- mp_benefitService 的 action 为 club.summary、club.claim、club.promo、club.bindGift、club.code、club.verify、club.ledger，沿用 {success,data} 或 {success:false,code,errMsg}。summary.data = {enabled:true, growth, level, scores, balanceCents, offers:[{id,title,desc,claimed}], gifts:[{title,amountCents,createdAt}]}。claim 入参 offerId（all 或单个），promo 入参 code，bindGift 入参 cardNo 和 pin。所有写入附 requestId。code 返回 {token,expiresAt}，verify 仅管理员可用。ledger 返回 {items:[{_id,title,scoresChange,createdAt,type}],nextCursor,hasMore}。沿用 listStore、redeem、listBenefits 与现有券码，七项新目录与以前券分开。
- users 新增 growth、balanceCents、scores 沿用。benefits 使用原有 _openid/status/expiresAt/createdAt/benefitCode，itemSnapshot 包含 title、desc、kind、faceValue(元)、minSpendCents、requiredScores 等，只有带 clubVersion:1 的已发行代金券可在线抵扣。礼品余额和积分都是用户独立资产。
- mp_orderService：getConfig.capabilities.clubEnabled；create 新增 club:{benefitId,useBalance,expectedTotalCents}；action club.quote 使用同 create 的购物车、配送参数及 club 选择，不写入，返回 data = {level,subtotalCents,discountCents,couponCents,deliveryFeeCents,balanceUsedCents,totalPriceCents,earnedScores,earnedGrowth}，订单持久化对应 order.club。订单折扣和券、余额均由服务端根据当前用户和商品重算。支付确认后每笔实付每满10元加1成长值、整元乘等级倍率向下取整赠分，有效一年。取消/超时解锁，成功退款扣回成长与积分，恢复礼品余额及符合条件的福利券。五档参数见 docs/design/顾客页面验收.md。
