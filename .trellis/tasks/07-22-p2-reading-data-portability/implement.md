# 阅读数据备份与恢复 TDD 实施计划

## 1. Preflight

- [x] 用户已授权并行接续；纯 contract/serializer 可先实施，DB restore/file flow 等待最终 state/position/folder specs 稳定。

## 2. Slice A：version 1 contract/serializer

### Red
- [x] 覆盖合法全量/空 document、strict fields、version、重复 identity/scope、状态语义、progress/time 边界。
- [x] 覆盖确定排序、固定字段序列和 serialize → parse 等价。
### Green / Refactor
- [x] 实现唯一 parser/serializer 与 portable scope/identity canonicalizer。

## 3. Slice B：export 与 preview

### Red
- [x] 真实 SQLite 覆盖 UUID 不同但稳定身份匹配、changed/unchanged/unmatched entry/scope/anchor。
- [x] DB snapshot 与网络 counter 证明 preview 零写入/零网络。
### Green / Refactor
- [x] 实现 ReadingDataService export/preview；复用 Feed URL normalization 和 folder path key。

## 4. Slice C：transaction restore

### Red
- [x] 覆盖状态 false/null 权威清除、position clear/upsert、scope clear/upsert、absent local data unchanged。
- [x] 覆盖中途失败整笔回滚、unmatched 可追踪、第二次 changed=0。
### Green / Refactor
- [x] 实现重新 resolve + 单 transaction restore，返回实际结果。

## 5. Slice D：HTTP/IPC/file coordinator

### Red
- [x] routes 覆盖 invalid/version/domain error/request id。
- [x] coordinator 覆盖 select/cancel/session type mismatch、请求失败保留、成功清理、原子 save 各失败点和路径不泄漏。
### Green / Refactor
- [x] 接通 reading-data routes、独立 pending session、原子文件保存。

## 6. Slice E：preview/result UI

### Red
- [x] 覆盖四类计数、unmatched 明细、取消零副作用、confirm 锁定、失败重试、成功文件名。
### Green / Refactor
- [x] 在数据迁移区挂真实导出/恢复动作，不新增设置占位页。

## 7. Verification

- [x] contracts/server/desktop 各自 typecheck + test:run。
- [x] production serializer/parser + 文件型 SQLite reopen + 原子恢复集成测试。
- [x] 全流程网络请求计数为零。
- [x] `bun run check`
- [x] `git diff --check`
- [x] `trellis-check` 与 reading-data portability spec 更新完成。
