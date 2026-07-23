# P3 标签与批量整理

## Goal

实现文章标签、Feed 默认标签与显式批量整理闭环。

## Requirements

- R1：使用 migration `012` 建立 Tag identity、名称规范、重名/删除语义和 Entry/Feed 关联。
- R2：用户标签不修改原始 Feed category；Feed 默认标签消费 `EntryChangeSet.insertedEntryIds`，只作用于后续新 Entry，历史回填必须预览并确认。
- R3：单篇与显式批量添加/移除标签返回真实影响数；任一非法目标导致整批回滚。
- R4：标签筛选与 P2 状态/文件夹/归档组合时使用统一查询语义，不创建平行列表状态机。
- R5：不提前实现自动主题建议或模型打标。

## Acceptance Criteria

- [ ] 标签 CRUD、Feed 默认标签、单篇/批量关联跨重启保持。
- [ ] 重名、删除被引用标签、批量部分缺失和并发状态失败显式可见。
- [ ] 标签筛选可与归档和阅读状态组合，结果可稳定分页。
- [ ] Desktop 键盘操作、真实 SQLite、包级与全仓质量门通过。

## Out of Scope

- AI 标签建议、多人共享标签、层级标签和通用知识图谱。
