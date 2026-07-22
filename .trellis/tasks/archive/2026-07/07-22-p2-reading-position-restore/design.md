# 正文与时间线位置恢复技术设计

## 1. Persistence

新增 `entry_reading_positions(entry_id PK/FK, progress REAL, updated_at_ms)`，约束 `0 <= progress <= 1`。新增 `reading_scope_positions(scope_key PK, scope_kind, scope_ref_id, anchor_entry_id FK ON DELETE SET NULL, updated_at_ms)`；scope key 由 contracts 中的稳定 scope canonicalizer 生成，server 写前再次解析并验证 kind/ref 一致。

正文位置和 scope 位置与抓取内容、阅读状态分别存储。位置 upsert 使用 service 注入的 now；相同值重复保存为幂等业务结果。

## 2. Public interface under test

- `get/saveEntryReadingPosition(entryId, progress)`。
- `get/saveReadingScopePosition(scope, anchorEntryId)`；scope 仅接受 inbox/unread/favorite/later/archive/feed/folder。
- reading list 增加 anchor-window query/result：输入 scope + anchorEntryId + limit，输出 `available` 窗口或 `unavailable`，并包含回到最新/继续向旧条目分页所需游标。
- HTTP/IPC/action 结果全部经 contracts；不存在 Entry/scope 显式 NOT_FOUND，anchor 不再匹配当前 filter 是合法 `unavailable` 结果而非隐式 fallback。

## 3. Article progress behavior

文章 pane 自身是滚动容器。progress 计算为 `scrollTop / max(1, scrollHeight-clientHeight)` 并 clamp 到 0–1；文章不可滚动时保存 0。Renderer 在用户滚动停止后节流保存，并在切换 Entry、scope 或卸载前 flush 最新值；每次失败显示当前 Entry 的非阻断 notice，后续用户滚动或显式重试触发真实写入。

明确打开 Entry 后先读取 position，等清洗正文挂载后应用相对 scroll；远程图片造成布局改变时，仅在用户尚未产生新滚动前允许重新应用一次保存 progress，避免覆盖用户当前动作。

## 4. Timeline anchor window

Renderer 用 IntersectionObserver 记录中栏最靠近容器顶部的可见 Entry id，但不持久化像素 offset。scope 离开前保存该 anchor。再次进入时读取 scope position：

1. 无记录：加载最新页。
2. 有 anchor：请求 server anchor window，加载后把 anchor 行滚到列表起始附近，`selectedEntryId` 仍为 null。
3. unavailable：加载最新页并显示“原位置已不在当前列表，已回到最新”。

anchor window 由 ReadingRepository 在同一 scope filter/order 中定位 anchor sort tuple，再读取从 anchor 开始的稳定旧向页面；响应显式指出存在更新内容，UI 提供“回到最新”重新加载第一页。不得从 Renderer 无界循环请求分页寻找 anchor。

## 5. Mock boundaries

- persistence/window query：真实 SQLite 和真实 reading filters。
- service time 可注入；不 mock scope canonicalizer。
- UI 允许 mock actions、IntersectionObserver 与 scroll metrics，必须断言没有自动打开。
- app restart test 使用真实文件型 database reopen，不用内存变量冒充持久化。

## 6. Rollback

保留位置表；旧版本忽略。不得删除位置数据作为恢复失败的 fallback。
