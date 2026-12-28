# 首次准备积分商品和卡券

[`prepare-club.js`](../../scripts/prepare-club.js) 从本地 UTF-8 JSON 或标准输入读取配置。默认只校验并显示条数，加 `--output` 才写入一个新文件。工具不联网、不访问数据库，也不会部署或启用会员服务。

## 1. 填写库存

将输入保存在仓库外权限受限的目录。下方是可校验的空库存样例，七项均显式填 0，表示已售罄。请按门店实际库存逐项填写非负整数。商品名、积分价格和门槛取自[候选目录](benefitService/catalog.js)。

```json
{
  "inventory": [
    { "id": "club_001", "stock": 0 },
    { "id": "club_002", "stock": 0 },
    { "id": "club_003", "stock": 0 },
    { "id": "club_004", "stock": 0 },
    { "id": "club_005", "stock": 0 },
    { "id": "club_006", "stock": 0 },
    { "id": "club_007", "stock": 0 }
  ],
  "promos": [],
  "gifts": []
}
```

## 2. 按需准备卡券

没有卡券时可保留空数组。添加卡券时通过受保护的环境变量提供与会员服务一致的 `MP_CLUB_SECRET`，使用至少 32 个字符的高强度随机值。勿将密钥写入 JSON、命令参数、日志、聊天或版本库。

| 数组 | 每条记录需要的字段 |
| --- | --- |
| `promos` | `code` 为 4 到 32 位英文字母、数字、下划线或连字符。另填 `offerId`、正整数 `stock` 和 `expiresAt` |
| `gifts` | `cardNo` 为 6 到 32 位英文字母、数字或连字符。`pin` 为 6 到 32 位英文字母或数字。另填正整数金额 `amountCents`（分）和 `expiresAt` |

- `expiresAt` 使用未来的 Unix 毫秒时间戳，决定优惠码和礼品卡可兑换的截止时刻。优惠券领取后的有效期另按服务端规则计算。
- `offerId` 可选 `welcome15`、`welcome30`、`tea5` 和 `welfare59`。同一账户对同一券种只可领取一次，领券中心与优惠码共用领取次数。
- 卡号和优惠码忽略字母大小写，密码区分大小写。输入文件含凭据原文，应限制访问。清单仅保留由密钥派生的标识、业务参数与状态。

## 3. 在项目根目录校验和导出

```powershell
node scripts/prepare-club.js "$HOME/club-private/input.json"
node scripts/prepare-club.js "$HOME/club-private/input.json" --output "$HOME/club-private/first-import.json"
```

使用标准输入时将输入路径替换为 `-`。目标文件已存在会失败，工具没有强制覆盖选项。导出后仍需限制清单访问权限。可用 `node --test test/club-prepare.test.js` 离线验证工具。

## 4. 首次导入前核对

清单标记 `schema: sugar_half`、`mode: insert-only`。两个数组分别对应 `sugar_half.mp_scores_store` 和 `sugar_half.mp_public_config`。每行格式为 `{ id, body }`，主键在 `id`，`body` 是不含顶层 `_id` 的 JSON 对象，符合 [PostgreSQL 适配器](../postgres/adapter/mini-pg.js)。卡券行的 `published` 固定为 `false`。

1. 核对库存、券种、卡面金额、有效期、目标环境和门店发卡台账。工具只检查同批重复，无法检查数据库或历史批次。换密码或换密钥都会改变礼品卡标识，重复发卡可能导致重复入账。
2. 清单仅供首次新增。后续经授权导入时，在事务内只使用新增操作，发生主键冲突需回滚并核对。**禁止覆盖、合并更新、清表或重复导入。** 覆盖会重置库存、兑换次数或已绑定状态。原有 `scores_001` 至 `scores_006` 和历史权益保留。
3. 在隔离环境验证权限、重复兑换、退款和余额对账后，再按发布流程决定是否启用。候选服务需要一致的 `MP_CLUB_ENABLED=true`。动态会员码、优惠码和礼品卡还需要 `MP_CLUB_SECRET`。门店核验需要 `FEATURE_STAFF_ENABLED=true` 和唯一的管理员角色。工具不会修改这些开关。
