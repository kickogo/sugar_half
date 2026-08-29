# 启动质量门核对

核对日期：2026-08-29

| 门 | 检查项 | 结果 | 证据 |
|---|---|---|---|
| A. 需求收敛 | A1 目标与用户价值明确 | ✓ | `prd.md` Goal 明确顾客、门店人员和上线闭环价值 |
| | A2 In/Out of Scope 明确 | ✓ | `prd.md` 按 P0/P1/P2 列出范围并单列 Out of Scope |
| | A3 验收标准可测试、可观察 | ✓ | `prd.md` 分阶段列出状态、幂等、越权、真机和失败关闭验收 |
| | A4 产品范围、UX 与风险决策已解决 | ✓ | 10 轮 `grill-session.md` 锁定会员、券、地址、退款、角色和内容决策 |
| | A5 阻塞性开放问题为空 | ✓ | `prd.md` Open Questions 明确无阻塞项 |
| | A6 技术未知已调研或延后且不改变 MVP | ✓ | 两份 research 覆盖代码证据与退款；生产凭据被定义为部署门而非需求未知 |
| B. PRD 收敛重写 | B1 无 TBD 或半成品占位 | ✓ | PRD 已完整重写，未保留模板占位 |
| | B2 无跨节重复陈述 | ✓ | 范围、合同、验收、部署门和风险各自承担单一职责 |
| | B3 file:line 锚点、决策、约束、验收映射保留 | ✓ | 背景含代码锚点；P0/P1/P2 与对应验收逐段映射 |
| | B4 已解决问题已合并或移除 | ✓ | grill 决策已吸收到 PRD，Open Questions 清空 |
| C. 复杂任务补件 | C1 `design.md` 包含架构边界、数据流合同、迁移、取舍、运维回滚 | ✓ | `design.md` 第 1–8 节完整覆盖 |
| | C2 `implement.md` 包含有序清单、验证命令、风险文件、回滚点、start 前检查 | ✓ | `implement.md` Phase 0–3、质量验证和完成定义完整覆盖 |
| | C3 轻量任务声明且未跳过硬性项 | ✓ | 本任务明确按复杂任务处理；未采用轻量豁免，C1/C2 均满足 |
| D. JSONL 清单 | D1 `implement.jsonl` 至少 1 条真实 spec/research | ✓ | 12 条真实条目，无 `_example` |
| | D2 `check.jsonl` 至少 1 条真实 spec/research | ✓ | 12 条真实条目，无 `_example` |
| E. 机器校验 | E1 `task.py validate` 通过 | ✓ | 输出 `implement.jsonl: ✓ (12 entries)`、`check.jsonl: ✓ (12 entries)`、`✓ All validations passed` |

结论：16/16 通过，可执行 `task.py start`。
