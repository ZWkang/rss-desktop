# P1 Feed 订阅本地应用闭环实施计划

## 阶段 0：规划收敛

- [x] P1 首轮以 macOS arm64 为必须通过的打包目标，其他平台未真实验证前不宣称支持。
- [x] 默认禁止 loopback、本机、私网、链路本地和云元数据地址；测试仅通过显式策略开放本地 fixture。
- [x] 锁定稳定版 `feedsmith@2.9.6`；解析前拒绝 `DOCTYPE/DTD`，不使用 3.x beta。
- [x] 完成 PRD convergence pass；用户已明确要求设置 goal 并执行完成。

## 阶段 1：本地应用运行时可行性门

- [x] 先写失败的生命周期测试：随包 Bun runtime 能执行 bundle 后服务入口、报告结构化 ready、响应真实 health、收到关闭请求后退出。
- [x] 为 sidecar 定义稳定 readiness/exit schema、loopback `port: 0`、每次启动访问凭据和明确 shutdown 行为。
- [x] 新增当前平台 sidecar 构建脚本：bundle 服务入口、复制官方签名 Bun runtime、验证权限与签名；任一产物缺失时直接失败。
- [x] 在 Electron Forge 中把 runtime 与入口同时装入 resources，并实现开发/打包两种显式路径解析，不从用户 `PATH` 查找 Bun 或服务。
- [x] 实现 Electron 主进程 local-service manager：从 `app.getPath('userData')` 派生数据库路径，暴露 `starting/ready/failed/interrupted` 状态，启动、验证 health、监控退出并关闭 sidecar。
- [x] 用真实 Electron package 验证应用可在移除 Bun/Node 路径的环境中启动随包 sidecar；真实 HTTPS 门发现 compiled Mach-O 被拒后，改用保留官方签名的随包 runtime + bundle 入口并通过同一门。

## 阶段 2：共享契约

- [x] 先写失败的契约测试，覆盖本地服务状态、Feed、Entry、创建请求、刷新结果、列表和关键非法数据。
- [x] 实现 Zod schema 与推导类型；HTTP 与 IPC 复用同一领域结构，不引入数据库行、端口或访问凭据。
- [x] 验证：`bun run --filter @agent-collab/contracts test` 与 `typecheck`。

## 阶段 3：迁移与 Repository

- [x] 先用真实临时 SQLite 文件写迁移、唯一约束、事务写入和重开查询的失败测试。
- [x] 新增独立 Feed/Entry 迁移；不修改既有 migration ID。
- [x] 实现 Feed/Entry repository 和稳定排序。
- [x] 验证开发临时数据库与 Electron `userData` 数据库都只通过显式路径初始化，不使用工作目录兜底。
- [x] 验证 server 数据库测试与 typecheck。

## 阶段 4：格式标准化

- [x] 为 RSS 2.0、Atom 1.0、JSON Feed 1.1 建立真实世界 fixture 与失败 fixture。
- [x] 先写格式检测、核心字段、日期、缺失字段和稳定 source key 的失败测试。
- [x] 实现 parser、normalizer 和 entry identity；不执行远程 HTML。
- [x] 验证 parser 单测与类型检查。

## 阶段 5：安全获取

- [x] 用真实本地 HTTP server 写重定向、HTTP 错误、超时、体积上限和私网策略测试。
- [x] 实现 URL 规范化、显式网络策略、重定向逐跳检查和有界响应读取。
- [x] 测试只通过显式配置允许 loopback，不根据 `NODE_ENV` 静默放宽。
- [x] 验证 network 单测和真实监听端口行为。

## 阶段 6：订阅服务与本地 HTTP

- [x] 先写创建、重复订阅、刷新新增、刷新无更新、查询、访问凭据和错误映射的失败测试。
- [x] 实现 service 编排和 `/api/feeds` 路由组；Renderer 不直接消费这些端点。
- [x] 更新根服务索引和 API 索引，只列出真实端点。
- [x] 使用共享 schema 解析响应，确保错误保留 request ID。
- [x] 验证 server 全包测试、typecheck、真实 socket smoke 和随包 runtime/entrypoint sidecar smoke。

## 阶段 7：Desktop IPC 与本地服务接线

- [x] 先写失败的 action/IPC 行为测试，覆盖服务启动中、就绪、启动失败、运行中断、添加、重复、刷新和查询。
- [x] 主进程实现本地 HTTP client，并为每次请求附加仅主进程持有的访问凭据。
- [x] 在现有 oRPC router/action 层暴露 Feed 行为；所有返回值进入 Renderer 前再由 `@agent-collab/contracts` 解析。
- [x] Renderer 不持有 sidecar 端口、凭据、数据库路径，不直接导入 Electron、Node 或 server 私有实现。
- [x] sidecar 运行中退出时把明确 lifecycle 状态送达 UI；不自动改连开发服务或返回缓存成功。

## 阶段 8：订阅管理界面

- [x] 根 `design.md` 是 P1 需求与设计取舍准绳；UI 阶段必须实际使用 `demos/reader-home.html` 作为界面参考，但只作参考、不照搬实现。
- [x] 页面目标、状态矩阵、字段来源和不可做能力已直接收敛到 `prd.md` 与 `design.md`，不再维护独立 UI 交接工件。
- [x] 先为表单校验、重复提交、来源选择、刷新和生命周期错误写失败的组件/交互测试。
- [x] 用真实 loader/action 数据替换 P0 状态页，覆盖服务初始化、空状态、首次成功、重复、无更新、抓取失败、解析失败和服务中断。
- [x] 评审设计是否逐项对齐根 `design.md`、只使用真实字段、包含全部失败状态，并且没有引入 P2/P4 占位能力。
- [x] 表单与来源/刷新动作使用原生可聚焦控件和明确可访问名称；加载状态不显示虚构进度。

## 阶段 9：应用级验证

- [x] `bun run check`
- [x] `git diff --check`
- [x] `bun run --filter @agent-collab/desktop package`
- [x] 从真实 `app.asar` 启动 Electron，确认 resources 中的 sidecar 被实际执行。
- [x] 服务层用真实 HTTP fixture 覆盖边界，打包应用用指定公网 Atom Feed 完成 `打开应用 → 添加 Feed → 持久化 → 关闭 → 重开 → 查询` 全链路。
- [x] 在不依赖用户 Bun/Node `PATH` 的环境中重复打包 E2E。
- [x] 分别验证 sidecar 缺失、启动失败、迁移失败、运行中崩溃和上游 Feed 失败的可见错误。
- [x] 复查迁移幂等、错误矩阵、日志敏感信息、孤儿进程和跨包依赖方向。
- [x] 更新相关 Trellis code-spec，再按任务边界提交。

## 依赖与回滚点

- 阶段 1 是完整本地应用的硬门：没有真实随包 sidecar，就不开始 Desktop Feed UI 接线。
- 阶段 2 的契约先于数据库、HTTP 和 IPC 消费者；阶段 3–6 形成服务能力后，阶段 7–8 才接入桌面。
- sidecar 构建与 Electron 资源装配保持独立提交边界，失败时可以连同 local-service manager 一起回滚，不留下失效 IPC。
- Feed schema 迁移只向前新增；回滚代码不得删除或静默改写已经写入的用户数据库。
- 若某平台无法产出可执行 sidecar，必须明确标记该平台未通过，不以外部 Bun 安装作为最终用户兜底。
