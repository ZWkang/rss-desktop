# P1-A Feed 订阅首个闭环实施计划

## 阶段 0：规划收敛

- [ ] 确认第一部分 UI 是否包含文章列表。
- [ ] 确认默认私网 Feed 策略。
- [ ] 调研并锁定 RSS/Atom/JSON Feed 与安全 XML 解析方案，记录选择依据。
- [ ] 完成 PRD convergence pass，并由用户批准进入实现。

## 阶段 1：共享契约

- [ ] 先写失败的契约测试，覆盖 Feed、Entry、创建请求、刷新结果、列表和非法数据。
- [ ] 实现 Zod schema 与推导类型，不引入数据库内部字段。
- [ ] 验证：`bun run --filter @agent-collab/contracts test` 与 `typecheck`。

## 阶段 2：迁移与 Repository

- [ ] 先用真实临时 SQLite 文件写迁移、唯一约束、事务写入和重开查询的失败测试。
- [ ] 新增独立 Feed/Entry 迁移；不修改 `001_repository_foundation`。
- [ ] 实现 Feed/Entry repository 和稳定排序。
- [ ] 把旧测试文件名 `control-plane.sqlite` 改为中性 RSS 名称。
- [ ] 验证 server 数据库测试、typecheck。

## 阶段 3：格式标准化

- [ ] 为 RSS 2.0、Atom 1.0、JSON Feed 1.1 建立真实世界 fixture 与失败 fixture。
- [ ] 先写格式检测、核心字段、日期、缺失字段和稳定 source key 的失败测试。
- [ ] 实现 parser、normalizer 和 entry identity；不执行远程 HTML。
- [ ] 验证 parser 单测与类型检查。

## 阶段 4：安全获取

- [ ] 用真实本地 HTTP server 写重定向、HTTP 错误、超时、体积上限和私网策略测试。
- [ ] 实现 URL 规范化、显式网络策略、重定向逐跳检查和有界响应读取。
- [ ] 测试只通过显式配置允许 loopback，不根据 `NODE_ENV` 静默放宽。
- [ ] 验证 network 单测和真实监听端口行为。

## 阶段 5：订阅服务与 HTTP 路由

- [ ] 先写创建、重复订阅、刷新新增、刷新无更新、查询和错误映射的失败测试。
- [ ] 实现 service 编排和 `/api/feeds` 路由组。
- [ ] 更新根服务索引和 API 索引，只列出真实端点。
- [ ] 使用共享 schema 解析响应，确保错误保留 request ID。
- [ ] 验证 server 全包测试、typecheck 和真实 socket smoke。

## 阶段 6：UI 设计交接与评审

- [x] 在任务目录建立 `ui-handoff.md`，记录任务 PRD、技术设计、当前视觉契约、现状截图、状态矩阵和 Claude 交付要求。
- [x] 临时 handoff 只保留跨会话摘要与项目内 `ui-handoff.md` 入口，不与项目工件重复维护细节。
- [ ] Claude 交付信息架构、关键状态稿、组件拆分、交互说明和明暗主题方案。
- [ ] 评审设计是否只使用真实字段、是否包含全部失败状态、是否引入 P2/P4 占位能力。
- [ ] UI 实现另设明确切片；未通过设计评审前不改桌面产品页面。

## 阶段 7：全量验证

- [ ] `bun run check`
- [ ] `git diff --check`
- [ ] 运行真实订阅集成测试并记录 fixture、数据库与 HTTP 证据。
- [ ] 复查迁移幂等、错误矩阵、日志敏感信息和跨包依赖方向。
- [ ] 更新相关 Trellis code-spec，再按任务边界提交。

## 风险与回滚点

- 网络策略与 XML parser 选型在阶段 0 锁定；证据不足时不得先写生产抓取器。
- 每阶段保持测试绿色并单独可回滚；不得把契约、迁移、解析和路由一次性混成不可分补丁。
- 若 UI 方案需要尚不存在的字段，先回到契约评审，不能在组件里发明临时字段。
