# P4 模型连接仓库证据

本文件只记录当前仓库可确认的事实、可复用模式和仍需产品决策的边界，不代替 PRD 决策。

## 1. 当前实现基线

- `packages/contracts/package.json`、`packages/server/package.json`、`packages/desktop/package.json` 和锁文件中没有 OpenAI SDK、AI SDK、LangChain 或 provider adapter。
- 当前唯一模型运行时是 `packages/server/src/advanced-search/embedding-runtime.ts` 的本地 embedding；它明确禁止远程模型下载和 HTTP fetch，不能复用为 OpenAI-compatible provider。
- 当前没有模型连接契约、数据库迁移、provider client 或可用设置入口。
- 设置导航已经有通用分区，但 `packages/desktop/src/components/settings/settings-shell.tsx` 中除外观外的多数分区仍是 `ComingSoonSection`；不能把现有设置页视为已经具备模型连接入口。

## 2. Electron 凭据边界

- Desktop 使用 Electron 43，类型声明提供 `safeStorage.isEncryptionAvailable()`、`encryptString()` 和 `decryptString()`。
- 仓库当前没有 `safeStorage` 或 `keytar` 实现；API 存在不等于项目已经具备安全凭据存储。
- Renderer 开启 sandbox/context isolation，preload 只暴露平台信息和 MessagePort。新凭据在创建或替换时必须经过 Renderer → MessagePort → Electron main，但公开读取契约不得把秘密返回 Renderer。
- `safeStorage` 只负责加解密，不负责持久化。应由 main 持有凭据协调器，并把带版本的密文保存在 Electron `userData` 下；现有 `atomic-write.ts` 只适合复用原子替换思路，不能直接当作秘密文件实现，因为它按 UTF-8 写入且没有明确文件权限。
- Linux 的 `safeStorage` 可能退化为 `basic_text`。安全存储不可用或后端不满足要求时必须显式失败，不能静默保存明文。
- 当前打包配置没有冻结正式 bundle/signing identity；现有 ad-hoc 产物只能证明本机 package/CDP 启动，不能证明正式签名或升级后的 Keychain 解密稳定性。

## 3. Main 与 Bun sidecar 的边界

- sidecar 的本地 API token 每次启动随机生成，只由 main 保留，并通过子进程环境传给 sidecar；生产环境缺失 token 会显式失败。
- 现有 main → sidecar 请求统一自动附加 Bearer token，sidecar 使用 constant-time 比较验证。
- 长期模型凭据不应放进 sidecar 环境变量。真实打包 PoC 需要比较并冻结一种窄传输方案：main 按调用解密后经受控 IPC/pipe 交付，或 sidecar 向 main 发起凭据代理请求。
- 现有 Renderer 可获得完整 router client，main 的 MessagePort 建立也没有按路由划分第二层授权；因此安全性必须主要由“秘密字段永不出现在读取契约”和 main-owned credential service 保证，不能假定 IPC 已有额外权限隔离。

## 4. 真实打包 PoC 门槛

- 使用真实 `app.asar`、隔离的 `userData`、窄 PATH、真实 sidecar 资源和 CDP 驱动，不用开发态或 mock 替代。
- app ready 后验证安全存储可用性，执行加密 → 落盘 → 应用重启 → 解密。
- 验证替换写入失败时旧凭据仍可用；删除后密文不可读取。
- 验证 Renderer、SQLite、错误、日志、stdout/stderr、argv、sidecar 环境和导出数据中都没有凭据。
- macOS 需要在最终稳定 bundle/signing identity 下验证跨重启、跨重新打包或升级解密；开发态 Electron、ad-hoc package 和正式签名包不能互相替代。
- Linux 需要显式拒绝或处理 `basic_text`，不得把它报告为安全存储成功。

## 5. Endpoint 与网络策略事实

- `packages/server/src/net/public-address.ts` 已有 `parseHttpUrl`、`PublicAddressPolicy` 和 `safeUrlLabel`：
  - 只接受 HTTP(S)；
  - 拒绝 URL 内嵌凭据；
  - 安全标签只保留 origin 和 pathname，不显示 query；
  - 当前默认阻止 loopback、私网和保留地址，并检查 DNS 返回的全部地址。
- feed/media fetcher 采用手动 redirect、逐跳重新校验、15 秒 timeout 和最多 5 次 redirect。
- 这些既有规则不能直接当作 P4 产品决定：当前策略允许公网明文 HTTP，却会阻止常见本地 OpenAI-compatible 服务。
- 现有地址策略只是 DNS 预检，随后仍让 `fetch(hostname)` 自行解析，没有 pin 已验证 IP，不能宣称已经完整防住 DNS rebinding。
- P4 可以先冻结为共同安全基线：URL 不得内嵌凭据；日志和错误不得显示 query；如允许 redirect，必须逐跳复验。是否允许本地、内网、明文 HTTP 和跨 origin redirect 仍需 grill。

## 6. 连接测试候选

- 当前连接元数据不包含 `modelId`，所以用 `POST /chat/completions` 探测既缺少必填模型，又可能产生费用。
- `/responses` 不是所有 OpenAI-compatible 服务都支持。
- 推荐首版用 `GET <baseUrl>/models`：
  - 不生成内容且通常不产生额外推理费用；
  - 能同时验证 DNS/TLS、认证、HTTP 状态和 OpenAI-like JSON 结构；
  - 成功结果只返回 `testedAtMs`、`durationMs` 和 `modelCount` 等脱敏摘要，不返回原始响应或 endpoint query。
- 推荐单次总 deadline 15 秒、零重试；P4 必须把 timeout 独立分类，不能沿用现有 fetcher 把 timeout 混入通用失败。
- 若产品要证明模型真实生成，则必须增加一次性 `modelId` 输入并明确可能收费，属于额外产品能力。

## 7. Provider 实现与错误

- 首版只有窄探测接口时，原生 `fetch` + strict Zod 足够；是否引入 OpenAI SDK 不能从现有依赖继承，也不应为未来能力提前扩面。
- 推荐 provider probe 作为 server 窄函数，用真实 Bun HTTP fixture 验证，不 mock fetch。
- 错误必须使用公共 envelope，并按原因保留稳定 code。候选包括：
  - `MODEL_CONNECTION_URL_BLOCKED`
  - `MODEL_CONNECTION_REDIRECT_BLOCKED`
  - `MODEL_CONNECTION_UNREACHABLE`
  - `MODEL_CONNECTION_TIMEOUT`
  - `MODEL_CONNECTION_UNAUTHORIZED`
  - `MODEL_CONNECTION_HTTP_ERROR`
  - `MODEL_CONNECTION_RESPONSE_INVALID`
  - CRUD 的 `NOT_FOUND`、`NAME_CONFLICT` 和 `IN_USE`
- 错误 message 只使用安全 URL 标签，绝不返回响应 body、Authorization 或 URL query。

## 8. 引用约束

- 仓库已有 tag 删除的同型实践：数据库 `ON DELETE RESTRICT`，repository transaction 先统计引用，route 返回 typed 409。
- 这证明 P4 不应静默级联；但连接被助手引用时究竟允许禁用、物理删除还是软删除仍是产品决策。
- 推荐候选语义：禁用保留引用但阻止后续调用；被引用的连接拒绝物理删除并返回 `MODEL_CONNECTION_IN_USE` 与 `assistantReferenceCount`。

