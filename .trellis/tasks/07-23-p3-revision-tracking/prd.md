# P3 文章修订追踪

## Goal

识别已发布文章更新，保存可追溯修订并展示内容差异。

## Requirements

- R1：本任务是 P3 第一前置任务，独占 Feed 写事务改造并产出 `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }`。
- R2：使用 migration `010` 建立稳定 revision identity、内容 hash、来源和发现时间；相同内容刷新幂等。
- R3：Feed 内容变化与网页正文变化分别记录来源，不把抓取噪声伪装成用户可见修订。
- R4：差异算法、保留策略、当前版本选择和失败恢复在规划阶段依据正文模型收敛。
- R5：新修订不得重置已读、收藏、稍后读、归档、标签或阅读位置。
- R6：Desktop 能查看版本时间、来源与差异，并回到对应原文。

## Acceptance Criteria

- [ ] 相同内容无新修订，实质变化产生可追溯版本，失败不覆盖最近成功版本。
- [ ] 重启、并发刷新、网页/Feed 双来源和保留策略有真实 SQLite 证据。
- [ ] 差异输出稳定、安全且不执行外部 HTML。
- [ ] Desktop、包级与全仓质量门通过。

## Out of Scope

- AI 变化总结、事件时间线和跨来源观点变化分析。
