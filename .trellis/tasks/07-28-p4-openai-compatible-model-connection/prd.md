# P4 OpenAI-compatible 模型连接

## Goal

让用户从产品预置的 OpenAI-compatible 供应商中选择一个供应商，指定模型并保存 API Key，供后续阅读助手执行单篇 AI 阅读模块。连接必须具备明确的 API Key 安全边界、真实连通性诊断和可审计配置状态，同时不把秘密暴露给 Renderer、SQLite、日志、错误或导出数据。

本任务只交付预置供应商模型连接与凭据边界，不提供自定义 endpoint/BYOK 入口，不注册阅读助手、不分配功能模块、不生成摘要，也不创建 P5 自动工作流。

## Background

- P3 已完成并正式归档，P4 是当前下一阶段。
- P4 父任务已冻结“模型连接 → 阅读助手 → 功能模块分配”三层关系；本任务只拥有第一层。
- P4 首版只支持 OpenAI-compatible 协议，其他供应商原生协议必须另建任务 grill。
- 阅读助手后续引用连接并选择具体模型；连接本身不等于助手，也不能直接成为摘要、解释、翻译或问答的模块分配目标。
- 首版认证输入是 API Key，不设计账号密码登录。保存后的 API Key 不能由 Renderer 读回明文；安全存储不可用时必须显式失败。
- 当前先实现“预置供应商 + 指定模型 + API Key”；自定义 endpoint/BYOK 作为后续独立任务重新 grill。
- 后续可能增加 Claude Code、Codex 等“智能体执行器”来接收 prompt。它们不是普通模型 API 连接，具有不同的认证、权限、工作目录和执行生命周期，必须作为独立连接类型和独立任务设计。
- 当前仓库尚无 P4 模型连接契约、provider adapter、AI 连接迁移或可用设置入口。
- 当前仓库没有 OpenAI SDK、AI SDK、LangChain 或 provider adapter；首版若只需要窄探测能力，优先用原生 `fetch` + strict Zod，不为未来能力提前引入 provider 框架。
- Electron 提供 `safeStorage`，但仓库没有现成实现；Linux 可能退化到 `basic_text`，当前打包身份也没有达到可证明正式 Keychain 稳定性的状态。
- 现有网络地址策略默认阻止 loopback/私网，却允许公网明文 HTTP；它不能直接继承为本任务产品策略。

## Requirements

- R1：连接至少具有稳定 ID、用户可识别名称、产品预置的供应商 ID 与 base URL、用户指定的模型 ID、API Key 引用、创建/更新时间和可公开读取的脱敏状态。用户不能在本任务中编辑 base URL。
- R2：API Key 只允许在创建或显式替换时由 Renderer 提交；保存后任何读取、列表、错误、日志、SQLite、备份或导出都不得返回明文或可逆秘密。首版不接受账号、密码或 URL userinfo 作为认证方式。
- R3：凭据由 Electron main 持有并使用平台安全存储；具体密文持久化与 main/Bun sidecar 传输边界必须由真实打包 PoC 决定。长期凭据不得放入 sidecar 环境变量，也不能凭开发环境、ad-hoc package 或 mock 宣称正式安全可用。
- R4：安全存储不可用、凭据缺失、连接不可达、超时、认证失败、HTTP 错误和响应结构异常必须分别产生稳定、可见的失败，不得伪装为连接成功。
- R5：连接测试必须发起一次真实、受控的 OpenAI-compatible 请求，并返回足以诊断配置的非秘密结果；具体探测接口和成功口径在 grill 后冻结。
- R6：连接配置、凭据和测试动作不得触发摘要生成、后台轮询、自动重试、模型回退或额外收费调用。
- R7：连接的更新、禁用和删除语义必须与后续阅读助手引用保持一致；不得用静默级联删除破坏助手配置。
- R8：只建立后续助手所需的最小公共边界，不为 Anthropic、Gemini、Ollama 原生协议或 P5 自动工作流创建占位 provider、端点或按钮。
- R9：注册连接时必须明确告知后续主动调用会把文章标题、作者、来源信息和完整正文发送到该连接；本任务不逐次弹窗，也不自动发送文章。
- R10：本任务的供应商 registry 只允许产品维护的 HTTPS base URL，用户不能输入或覆盖 endpoint；重定向必须逐跳重新验证，且禁止从 HTTPS 降级到 HTTP；日志和错误不得显示 URL query。此前确认的公网/私网 HTTPS与 loopback HTTP 策略保留给后续自定义 endpoint/BYOK 任务。
- R11：供应商 ID 和模型 ID 必须是后续 AI 用量账本可稳定引用的公开标识；本任务的连接测试不属于内容生成调用，不写入 token/成本 Dashboard。

## Initial Observable Behavior Slices

| Slice | Public surface | Action | Expected result | Real boundary / mock boundary |
| --- | --- | --- | --- | --- |
| 创建连接 | connection create contract / IPC | 选择预置供应商、指定模型并提交新 API Key | 保存供应商、模型、公开元数据与受保护 API Key 引用，响应不含明文秘密 | 真实安全存储 PoC；不 mock API Key 泄露检查 |
| 读取连接 | connection list/detail contract | 查询已保存连接 | 只返回脱敏状态和非秘密元数据 | 真实临时持久化；不读取安全存储明文 |
| 测试连接 | connection test command | 用户主动测试 | 返回明确成功或稳定诊断，且测试次数可断言 | 受控真实 HTTP fixture；不 mock HTTP/错误解析 |
| 替换 API Key | connection update command | 显式提交新 API Key | 新调用只使用新 API Key；响应仍不回显秘密 | 真实安全存储替换/失败边界 |
| 安全存储失败 | create/update command | 当前平台安全存储不可用 | 零配置成功、零明文持久化并显式失败 | 真实 packaged PoC 或可证明的系统边界 |
| 引用约束 | disable/delete command | 连接已被后续助手引用 | 按 grill 后冻结的规则显式允许或拒绝，不静默级联 | 真实 SQLite 引用约束；不 mock repository |

## Acceptance Criteria

- [ ] 连接的公开契约不包含 API Key 明文或可逆秘密，关键非法输入和畸形响应均被严格拒绝。
- [ ] 供应商 registry 不接受用户覆盖 base URL，并覆盖 HTTPS、逐跳重定向、HTTPS 降级和 URL query 脱敏。
- [ ] 真实打包 PoC 证明凭据安全存储、读取和 main/sidecar 传输边界；不可用时显式失败。
- [ ] macOS 在最终稳定 bundle/signing identity 下验证跨重启与跨重新打包/升级解密；Linux 不把 `basic_text` 报告为安全存储成功。
- [ ] 受控 OpenAI-compatible HTTP fixture 覆盖成功、认证失败、不可达、超时、HTTP 错误和结构异常。
- [ ] 创建、读取、替换凭据、测试、禁用和删除的最终语义均有公开接口与可观察结果。
- [ ] SQLite、日志、错误、IPC 读取响应、阅读数据导出和任务产物不包含凭据明文。
- [ ] 没有阅读助手、模块分配、摘要调用、后台重试或其他 provider 占位实现。
- [ ] Contracts、Server、Desktop 最窄测试、desktop package、packaged Electron E2E、`bun run check`、`bun run check:residue` 和 `git diff --check` 通过。

## Out of Scope

- 阅读助手 CRUD、角色提示词版本与模块分配。
- 摘要、要点、解释、翻译、文章问答及其数据/UI。
- 供应商原生协议、自动模型发现、模型路由、fallback、流式输出和后台健康检查。
- 自定义 OpenAI-compatible endpoint/BYOK，以及 Claude Code、Codex 等接收 prompt 的智能体执行器。
- AI 用量账本、Metrics Dashboard 与成本计算；它们作为依赖真实模型调用契约的独立子任务。
- 跨设备同步、团队凭据共享和外部秘密管理服务。

## Open Questions

- 首版预置哪些 OpenAI-compatible 供应商。
- 连接测试调用哪个 OpenAI-compatible 接口，以及测试成功的最低证明。
- API Key 替换失败时旧 Key 是否保留，连接是否支持“无 API Key”模式。
- 禁用和删除与后续助手引用的约束。
- 设置页管理入口的最小信息层级与是否等待单独视觉设计。
