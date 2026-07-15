# 共享工作区规范

## 适用范围

这些规则适用于根工作区和 `packages/*` 全部包。

## 包边界与依赖方向

- `packages/contracts` 只拥有跨进程、跨包的 Zod 契约和推导类型，不依赖其他工作区包。
- `packages/server` 和 `packages/desktop` 可以依赖 `@agent-collab/contracts`，但不能互相导入实现。
- `packages/cli` 是独立命令入口；尚未接入的能力不能通过占位命令、固定成功输出或模拟结果伪装成已实现。
- 工作区内部依赖统一使用 `workspace:*`。根 `package.json` 只负责工作区编排、质量门和发布工具。

当前证据：根 `package.json`、四个包的 `package.json`、`tests/repository.test.ts`。

## 边界验证与类型

- 外部环境变量、HTTP 响应、IPC 返回值等 `unknown` 数据必须在拥有该边界的位置解析。
- 跨包数据结构优先在 `packages/contracts/src/index.ts` 定义 Zod schema，再用 `z.infer` 推导类型；不要手写一份平行接口。
- TypeScript 保持严格模式，不用 `any` 绕过设计问题。自动生成的 `packages/desktop/src/routeTree.gen.ts` 除外，且不得手工编辑。

## 错误策略

- 失败必须显式暴露：抛出错误、返回非零退出码、生成结构化错误响应或让测试失败。
- 不新增静默降级、模拟成功、吞错或仅为“先跑起来”设置的隐式限制。
- 只有真正可恢复的边界才允许捕获错误；捕获后必须保留上下文并有明确日志或用户反馈。

当前证据：`packages/server/src/config/env.ts`、`packages/server/src/middleware/error-handler.ts`、`packages/cli/src/cli.ts`。

## 文档与命名

- 项目自有 Markdown、用户可见文案和规划使用简体中文；代码标识符、包名和协议字段保持英文。
- 新包使用 `@agent-collab/*` 命名空间；包名、二进制名和桌面 `productName` 继续使用 `Agent Collab` 工程标识。
- 产品定义和阶段名称以根目录 `BLUEPRINT.md` 为准；代码级重命名必须作为独立任务处理。
- 研究文档只提供证据和候选能力，不能覆盖蓝图或把规划能力写成当前事实。
- 当前仓库不得重新引入原项目名称、原项目领域表名或业务文案；`bun run check:residue` 是强制检查。

### 设计源文件与实现规约边界

- 根目录 `design.md` 是用户拥有的设计源文件，默认只读。只有用户明确要求修改 `design.md` 时才允许编辑；“参考”“对齐”“以其为准”或要求实现某个设计，都不构成修改授权。
- 平台适配、布局几何、编码约束、验证门槛和实现中发现的规则统一写入对应的 `.trellis/spec/`，不得为了迁就当前代码而反向改写 `design.md`。
- 开始编辑 `design.md` 前必须在当前用户请求中找到直接、明确的修改授权；没有授权就保持文件不变。

错误做法：为了记录 Electron 标题栏预留或当前组件结构，直接向 `design.md` 增加实现规则。

正确做法：保持 `design.md` 原文不变，把 Electron 约束写入 `.trellis/spec/desktop/`，让实现代码适配设计源文件。

## 质量门

提交前至少执行：

```bash
bun run check
git diff --check
```

涉及桌面打包链路时还要执行：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

测试必须覆盖真实边界。服务端烟测使用真实监听端口，桌面 E2E 使用实际生成的 `app.asar`，不能用假响应代替。

## 场景：打包桌面应用中的 Feed 订阅闭环

### 1. Scope / Trigger

- 触发条件：变更 Feed/Entry 契约、本地服务生命周期、Feed HTTP 路由、SQLite Feed 数据或桌面 Feed action/UI。
- 这是跨 Electron、IPC、loopback HTTP、Bun sidecar 与 SQLite 的基础设施链路，任何单层改动都必须按完整数据流验证。

### 2. Signatures

- HTTP：`POST /api/feeds`、`GET /api/feeds`、`GET /api/feeds/:feedId`、`GET /api/feeds/:feedId/entries?limit=&cursor=`、`POST /api/feeds/:feedId/refresh`。
- Desktop IPC：`feed.getLocalServiceStatus`、`feed.createFeed`、`feed.listFeeds`、`feed.getFeed`、`feed.listEntries`、`feed.refreshFeed`。
- SQLite：`feeds.url` 唯一，`entries(feed_id, source_key)` 唯一，`entries.feed_id` 外键指向 `feeds.id`。
- Sidecar：`agent-collab-bun agent-collab-server.js`，以结构化 `sidecar-ready` 或 `sidecar-failure` stdout 事件报告生命周期。

### 3. Contracts

- 创建请求：`{ url: string }`，只接受无内嵌凭据的公开 `http:` / `https:` URL。
- Feed/Entry、刷新结论、分页、稳定错误和生命周期状态只由 `@agent-collab/contracts` 的 Zod schema 定义；HTTP 生产者、IPC handler 和 Renderer action 都要解析对应 schema。
- 生产 sidecar 必需环境变量：`NODE_ENV=production`、`SERVER_HOST=127.0.0.1`、`SERVER_PORT=0`、`DATABASE_PATH`、`LOCAL_API_TOKEN`。
- `DATABASE_PATH` 由 Electron `userData` 派生；端口和 token 只存在于主进程，Renderer 不可见。
- 打包资源必须同时包含可执行的 `agent-collab-bun` 与可读的 `agent-collab-server.js`。macOS 打包必须保留 Bun runtime 的有效签名，不能改用 ad-hoc compiled 二进制或用户 `PATH` 中的 Bun。

### 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 请求或 URL 非法 | `400 INVALID_REQUEST` |
| 初始目标或重定向目标受限 | `403 FEED_URL_BLOCKED` / `FEED_REDIRECT_BLOCKED` |
| 已存在的规范化 Feed URL | `409 FEED_ALREADY_EXISTS`，包含 `existingFeedId` |
| Feed 不存在 | `404 FEED_NOT_FOUND` |
| 上游网络/HTTP 失败 | `502 FEED_FETCH_FAILED` / `FEED_HTTP_ERROR` |
| 格式不支持或已识别但解析失败 | `422 FEED_FORMAT_UNSUPPORTED` / `FEED_PARSE_FAILED` |
| sidecar 资源、迁移、监听或启动失败 | 生命周期 `failed`，保留具体 `stage`、message 与 exit code |
| ready 后 sidecar 退出 | 生命周期 `interrupted`，不能改连开发服务或返回缓存成功 |

每次重定向都要重新执行网络地址策略。错误消息不能包含 URL 查询参数、访问凭据或 Feed 正文。

### 5. Good / Base / Bad Cases

- Good：打包应用在 `PATH=/usr/bin:/bin` 下订阅真实公开 Feed，重复提交返回冲突，手动刷新返回 `updated` 或 `unchanged`，关闭重开后从同一 SQLite 恢复。
- Base：RSS 2.0、Atom 1.0、JSON Feed 1.1 fixture 进入同一 Feed/Entry 模型；缺失发布日期时保持 `null`，不使用当前时间伪造。
- Bad：私网 URL、带凭据 URL、受限重定向、超时、超大响应、DTD、损坏 Feed、迁移失败或 sidecar 中断都必须形成稳定错误并在 UI 可见。

### 6. Tests Required

- Contracts：合法 Feed/Entry/生命周期/错误通过；非法 URL、枚举、时间戳和响应被拒绝。
- Server：真实 HTTP fixture 覆盖重定向、超时、HTTP 状态、体积限制和地址策略；真实临时 SQLite 覆盖迁移幂等、事务回滚、唯一约束与重开查询。
- Desktop unit：action 再解析 IPC 数据；manager 覆盖缺失资源、启动超时、迁移失败和 ready 后异常退出；组件覆盖 Enter 提交、重复、无更新、上游失败和生命周期失败。
- Package E2E：先 `package`，再从真实 `.app` / `app.asar` 启动，断言 resources 权限、无 Bun/Node PATH、真实公网 Feed、重复/刷新、完整关闭重开和无 renderer error。
- 收尾：`bun run check`、`git diff --check`，并确认没有残留 Electron 或 sidecar 进程。

### 7. Wrong vs Correct

#### Wrong

```ts
// Renderer 直接知道端口并绕过 IPC/契约。
await fetch('http://127.0.0.1:8787/api/feeds');

// 缺少随包 runtime 时静默改用用户环境。
spawn('bun', ['agent-collab-server.js']);
```

#### Correct

```ts
// Renderer action 只调用类型化 IPC，并在边界重新解析。
const result = feedListActionResultSchema.parse(await ipc.client.feed.listFeeds());

// 主进程只执行已验证的应用资源，并显式暴露缺失/退出状态。
spawn(runtimePath, [entrypointPath], { env: productionSidecarEnv });
```
