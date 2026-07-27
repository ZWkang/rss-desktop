# P4 AI 阅读辅助父级设计

## 1. 设计职责

本文件只规定首批 P4 子任务之间共享的架构边界、依赖顺序和集成完成门。模型连接、阅读助手、摘要数据和摘要 UI 的详细 schema、接口、迁移与交互必须在对应子任务 grill 后写入各自 `design.md`，不得从本文件直接派发宽泛实现。

## 2. 逻辑模型

```text
Model Connection
  └─ provider protocol / endpoint / credential reference
           ▲
           │
Reading Assistant
  └─ name / model / role prompt revision / input boundary
           ▲
           │
Module Assignment
  └─ summary | explanation | translation | article-qa → one assistant
           │
           ▼
Article + effective full content revision
  → explicit user invocation
  → module-owned prompt and output contract
  → provider response
  → structure and evidence validation
  → immutable AI generation record
```

模型连接、阅读助手与模块分配是用户配置；文章、正文快照和修订是权威输入；摘要和要点是可过期、可重建但需要审计的派生数据。任何 AI 处理都不能修改原始文章、订阅、标签或阅读状态。

## 3. 包与进程边界

| Owner | Parent-level responsibility |
| --- | --- |
| `@agent-collab/contracts` | 定义跨 HTTP、IPC 和包边界的连接公开视图、助手、模块分配、摘要生成状态、结构化结果与稳定错误；所有秘密字段默认不属于读取响应 |
| `@agent-collab/server` | 拥有连接元数据、助手与分配、有效正文选择、模型适配、响应验证、SQLite 迁移、不可变生成历史和过期判定 |
| Electron main / IPC | 拥有保存凭据的受保护边界；Renderer 只能在创建或更新时提交新秘密，之后不能读回明文；调用时只在明确需要的受控链路中提供凭据 |
| Desktop Renderer | 只消费解析后的公开契约；设置与阅读入口不得接触服务端口、本地 API token、数据库路径或已保存密钥 |
| `@agent-collab/cli` | 首批不增加 AI 命令；没有真实 CLI 用户路径时不得创建占位入口 |

凭据采用何种 Electron/Bun 存储与传输机制，必须在“模型连接”子任务中通过真实打包 PoC 决定。本父级只冻结以下门槛：不得明文写入 SQLite、日志、错误、文章数据或导出文件；不得把保存后的密钥返回 Renderer；安全存储不可用时显式失败。

## 4. 摘要数据流

```text
Renderer: user clicks generate
  → IPC/action carries entry id + summary module intent
  → resolve exactly one assigned assistant
  → resolve assistant revision + connection + model
  → resolve effective full content and immutable content revision
  → reject unassigned / summary-only / empty / oversized input before provider call
  → call configured OpenAI-compatible endpoint once, non-streaming
  → parse module-owned structured output
  → verify every evidence excerpt against the exact normalized input
  → persist immutable success or structured failure metadata
  → return latest current result or explicit failure
```

不得自动提取后静默继续、自动切换助手、自动切换模型、静默截断、自动分块、自动重试产生额外费用，或把无效响应包装成部分成功。

## 5. 版本与新鲜度

摘要当前性至少由以下输入共同决定：

- 文章与有效正文的稳定修订身份；
- 阅读助手配置修订；
- 模型连接身份与模型名称；
- 摘要模块提示版本和结果 schema 版本。

任一身份变化后旧记录仍保留，但不再是当前结果。重新生成只能来自用户明确操作，并创建新记录，不覆盖旧记录。

## 6. 首批依赖顺序

```text
P3 closeout + blueprint calibration

Model connection + credential boundary
  → Assistant registry + module assignment
      → Summary generation + persistence
          → Claude-approved summary UI
```

P3 收尾可以独立先完成。模型连接是助手注册的前置；连接和助手契约都稳定后才能设计摘要公共接口；摘要 UI 还必须等待 Claude 设计返回并通过单独 grill。

## 7. Observable behavior slices

| Slice | Public boundary under test | Observable result | Real boundary / mock rule |
| --- | --- | --- | --- |
| P3 状态校准 | 蓝图与 Trellis task metadata | P3 标为真实完成，P4 标为下一阶段，隐藏入口单独说明 | 使用当前 git、测试与 task 证据，不凭文案猜测 |
| 注册模型连接 | HTTP/IPC connection create/update/read/test | 保存后只返回脱敏公开视图；真实测试成功或显式错误 | 受控真实 HTTP fixture；不得 mock 契约、凭据泄露检查或错误解析 |
| 注册助手与分配 | HTTP/IPC assistant and assignment commands | 多助手可共享连接；每模块一个默认助手；未分配显式不可用 | 真实临时 SQLite；不 mock 约束或迁移 |
| 生成摘要 | summary command/query | 完整正文生成结构化摘要与有证据要点，保存当前结果与元数据 | 真实本地 provider fixture；模型文本可由 fixture 控制，但结构解析和证据验证不可 mock |
| 拒绝无效输入 | summary command | Feed 摘要、无正文、超长、未分配、无凭据在调用前失败 | 断言 fixture 未收到请求 |
| 拒绝无效输出 | provider response boundary | 结构错误或证据不匹配保存结构化失败，不出现成功摘要 | 不 mock schema 与证据匹配器 |
| 过期与重新生成 | summary query/command | 配置或正文变化后旧结果标记过期；仅手动生成新历史 | 真实 SQLite 版本与重开验证 |
| Desktop 可见闭环 | packaged Electron app | Claude 方案中的入口、状态、错误、结果与证据行为真实可见 | 真实 `app.asar` + 受控 provider fixture，不使用假成功 UI |

## 8. Compatibility and rollback

- 数据迁移保持幂等和前向增加；AI 表与失败不能破坏 Entry、P3 派生正文或阅读状态。
- AI 功能未配置或失败时，订阅、刷新、搜索与阅读仍可正常使用，但错误必须可见。
- 子任务以独立 worktree 和提交交付；下游只能消费已冻结的公开契约，不复制上游 schema。
- 删除或禁用连接、助手以及清理生成历史的引用与恢复语义，由对应子任务 grill 后确定，不在父级假设级联行为。
