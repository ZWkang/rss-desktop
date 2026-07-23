# P3 高级信息管理协调设计

## 架构边界

- 原始 Feed Entry 继续由现有 Feed 写事务拥有；网页正文、搜索文档、用户标签/规则、修订与聚合分别独立持久化。
- Contracts 只定义跨 HTTP/IPC/包边界的严格 schema；Server 拥有抓取、解析、SQLite、检索和聚合；Desktop 只通过类型化 IPC/action 消费。
- P2 搜索入口作为 P3 进阶检索的唯一产品入口，不保留两套互相分叉的搜索 UI。

## 依赖数据流

```text
Feed Entry
  → Revision / EntryChangeSet
      ├─ Web Content ───────────────┐
      ├─ Tags ─────────────────────┼─→ Advanced Search → Saved Search / Rules
      └─ Content Fingerprint ──────┴───────────────────→ Near-Duplicate Clustering
```

## 共享热区所有权

| 热区 | 规则 |
| --- | --- |
| Contracts index | 每个子任务只拥有自己的 schema 区块；公共 query/filter 形状由进阶检索任务先稳定 |
| Feed 写事务 | 修订任务独占 `EntryChangeSet` 和 revision 写入点；其他任务消费结果，禁止各自在 Entry insert/update 中追加 side effect |
| SQLite migration 列表 | 父任务预留 `010` 修订、`011` 正文、`012` 标签、`013` 检索、`014` 保存搜索/规则、`015` 近重复 |
| Server route/app 聚合 | 子任务提交独立 route/service；父任务合并时统一注册与构造依赖 |
| Desktop preload/IPC | 子任务拥有独立 channel/action；Renderer 不获得端口、token 或文件路径 |
| 阅读工作台/搜索 UI | 子任务新增独立 action/component；父任务作为唯一 UI integrator 挂载 ArticlePane、Sidebar、EntryList 与 SelectionActionBar |
| 阅读数据迁移 | 标签、Feed 默认标签、保存搜索和规则由父任务统一设计 version 2；派生正文/索引/聚合不进入用户数据备份 |

## 兼容与回滚

- 所有 migration 幂等且只前向增加新表/列；派生数据失败不能损坏原始 Entry 与 P2 阅读状态。
- 派生索引和聚合必须可从权威正文/标签/规则重建；重建失败显式阻止成功状态。
- FTS5 可作为词法基线，但中文 tokenizer、向量模型/维度与索引能力必须显式选型；运行时不可用时返回明确 unavailable，不静默退回 P2 contains。
- 子任务独立分支可逐个回滚；父任务只在依赖契约通过集成检查后合并下一波。
