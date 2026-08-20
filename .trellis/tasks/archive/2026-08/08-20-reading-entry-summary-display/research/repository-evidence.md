# 仓库与运行时证据

## 1. 运行版本

- 截图对应主 checkout 启动的 Electron，主 checkout 与当前 worktree 的 `HEAD` 都是 `dca41e6`。
- 当前 worktree 在任务创建前没有源码改动；主 checkout 的既有 Trellis 改动不属于本任务。

## 2. UI 证据

- `packages/desktop/src/components/feed-workspace.tsx:3238-3270`：来源标题带 `truncate`，标题与全部标记已读、选择、刷新来源共用同一横向 flex 行。
- `packages/desktop/src/components/feed-workspace.tsx:3402-3409`：条目标题与摘要均带 `line-clamp-2`。
- `packages/desktop/src/components/feed-workspace.tsx:3978-3982`：正文头部再次把 `article.summary` 当普通文本渲染。
- React 对字符串子节点执行 HTML 转义，因此 `<div>`、`<img>` 等被显示为文字而不会成为元素。这一行为避免了不可信 Feed 内容直接执行。
- `packages/desktop/src/lib/entry-content.ts` 已拥有正文 HTML 的 DOMPurify 清洗与图片代理策略；列表摘要不应借用 `dangerouslySetInnerHTML` 绕过该边界。

## 3. Feed 与真实数据证据

- `packages/server/src/feed/parser.ts:114-123` 把 RSS `item.description` 原样写入 `summary`，并把 `content:encoded` 写入 `contentHtml`。
- 真实本地 Hackaday Feed 行同时具有 HTML `summary` 和独立 `content_html`。`summary` 长度约为 1.4k-2.2k 字符，前部主要是 `<div><img ...>` 及图片属性，尾部才是一个可读摘要句和 read-more 链接。
- 因此问题不是浏览器缺少 HTML 能力，而是 UI 把“可能含 HTML 的不可信摘要源”当作已经可读的纯文本。
- P1 归档设计明确规定远程 HTML 只作为不可信字符串保存，当时没有承担文章列表渲染或全文清洗；P2 列表后来直接消费该字段，形成了缺失的展示适配层。

## 4. Git 历史证据

- RSS `description -> summary` 映射来自 `15aadb8d`，日期为 2026-07-15。
- 列表的 `line-clamp-2` 与直接 `{entry.summary}` 渲染来自 `bf72ddec`，日期为 2026-07-16。
- 2026-08-20 的外观偏好提交只调整了列表密度相关 class，没有引入这两个根因。

## 5. 最小修复边界

- 在 Desktop 展示边界提供纯文本投影：解析惰性 HTML 文档，忽略 script/style/template/noscript 等非内容节点，保留可见文本，解码 HTML 实体并归一化空白。
- 来源标题、文章标题和投影后的摘要全部自然换行完整展示。
- 不改 Entry 公共契约、不改 SQLite、不直接执行摘要 HTML、不改变正文清洗与图片代理。
- 该边界会立即修复已经入库的数据，不依赖上游返回 200 或创建新的 Entry revision。
