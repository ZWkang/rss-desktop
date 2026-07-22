# 正文与时间线位置恢复 TDD 实施计划

## 1. Preflight

- [x] 已确认 collections/batch、folder 与 FeedWorkspace 公共契约稳定，按最新七类 ReadingScope 实施。

## 2. Slice A：位置 contracts 与 migration

### Red
- [x] contracts 覆盖 progress 边界、scope/ref、available/unavailable window。
- [x] 真实 SQLite 覆盖 migration、FK、upsert、scope 隔离、reopen。
### Green / Refactor
- [x] 新增位置 schemas、canonicalizer、migration 与 repository。

## 3. Slice B：正文保存/恢复

### Red
- [x] service/route/action 覆盖 get/save、missing Entry、重复保存和错误传播。
- [x] UI 覆盖相对计算、明确打开后恢复、不自动打开、图片布局与用户滚动竞争、失败重试。
### Green / Refactor
- [x] 接通 article position actions、节流保存和 flush；错误非阻断且可见。

## 4. Slice C：时间线锚点窗口

### Red
- [x] repository 覆盖各 scope、新 Entry 插入、并列时间、锚点过滤移除、坏 scope/anchor。
- [x] UI 覆盖观察首可见行、scope 切换保存、available restore、unavailable 提示、回到最新。
### Green / Refactor
- [x] 实现 server anchor window，禁止 Renderer 无界翻页；恢复后 selected entry 仍为空。

## 5. Verification

- [x] contracts/server/desktop 各自 typecheck + test:run。
- [x] 文件型 SQLite 关闭重开恢复集成测试。
- [x] `bun run check`
- [x] `git diff --check`
- [x] `trellis-check` 与位置 spec 更新完成。
