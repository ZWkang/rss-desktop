# `@agent-collab/server` 规范

## 分层

- `src/config/`：把进程环境解析成严格的 `ServerConfig`。
- `src/db/`：SQLite 连接、schema 和迁移。
- `src/feed/`：URL policy、真实 HTTP 获取、格式解析、标准化和服务编排。
- `src/http/`：统一响应构造。
- `src/middleware/`：请求上下文、日志和错误映射。
- `src/routes/`：Hono 路由组合。
- `scripts/build-sidecar.ts`：bundle 服务入口并复制、验证当前官方签名 Bun runtime。
- `src/app.ts`：组装纯 Hono 应用；`src/server.ts` 才负责监听端口和生命周期。

不要让路由直接读取 `process.env`、创建数据库连接或启动监听器。

## 配置

`packages/server/src/config/env.ts` 是唯一环境变量入口。原始值先由 Zod 解析，再转换成内部配置。开发环境可以使用明确的本地默认数据库；`test` 和 `production` 缺少 `DATABASE_PATH` 时必须失败，不能静默落到开发文件。

## HTTP 约定

- 中间件顺序保持为请求上下文、请求日志、全局错误处理，再挂载路由。
- 每个响应携带请求标识；成功响应遵循共享契约，错误使用 `createErrorResponse`。
- 未知路由返回明确的 `NOT_FOUND` 和 404，不返回 HTML 或固定成功文本。
- 新端点必须同时更新根服务索引中的 `endpoints`，并增加 Hono `app.request` 测试。
- `/api/feeds` 由 `LOCAL_API_TOKEN` bearer 凭据保护。Feed 错误使用共享稳定代码；未知错误继续抛给全局错误处理，不能吞成无更新。

参考：`packages/server/src/app.ts`、`src/middleware/request-context.ts`、`src/middleware/error-handler.ts`。

## SQLite

- 连接创建后立即启用 `PRAGMA foreign_keys = ON`。
- schema 变更以稳定迁移 ID 记录到 `schema_migrations`，一组语句在事务中执行。
- 当前存在 `feeds` 与 `entries`：`feeds.url` 唯一，`entries(feed_id, source_key)` 唯一，首次 Feed/Entry 写入必须处于同一事务。不得提前创建没有契约和用例支撑的阅读状态、搜索或 AI 表。

参考：`packages/server/src/db/client.ts`、`src/db/schema.ts`、`src/db/client.test.ts`。

## 验证

普通路由使用进程内请求测试；服务启动逻辑还要保留真实 socket 烟测。数据库测试使用临时文件或 `:memory:`，并验证迁移幂等性、事务回滚、唯一约束、重开查询和外键状态。Feed fetch 测试使用真实本地 HTTP server 与显式注入的测试网络策略，不 mock `fetch`，也不根据环境静默开放私网。
