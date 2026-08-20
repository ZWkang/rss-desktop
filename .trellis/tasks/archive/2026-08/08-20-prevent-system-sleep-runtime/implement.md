# 运行时防止系统休眠实施计划

## 1. 开发前门禁

- [x] 创建并切换到 `feat/prevent-system-sleep-runtime`，保持任务基线为 `main`。
- [x] 加载 `trellis-before-dev`，读取 shared、contracts backend/frontend、desktop frontend 规范及本任务 research。
- [x] Phase 2 使用 `trellis-implement` 子 Agent；检查使用独立 `trellis-check` 子 Agent。
- [x] UI 复用现有 SettingsCard/SettingsRow/SettingsSwitch；按 `shadcn` Skill 核对 disabled/loading 与 Spinner 约定。
- [x] 非平凡 React 异步状态实现加载 `vercel-react-best-practices`；实质性交互变更已用 `web-design-guidelines` 审查。

## 2. Slice 1：共享合同与 Main store（红 -> 绿）

1. 在 contracts 增加严格的 `desktopRuntimeSettingsSchema`、update schema 与推导类型，先写合法/非法边界测试。
2. 新增 main-only version 1 document schema 和默认设置常量。
3. 新增 runtime settings store，读取缺失文件为默认关闭，严格解析存在文件，复用 atomic write。
4. 测试缺文件、合法文件、损坏文件、原子写入与路径脱敏失败。

验证：

```bash
bun test packages/contracts/src/desktop-runtime-settings-contracts.test.ts
bun run --filter @agent-collab/desktop test:run -- runtime-settings-store
```

回滚点：删除新增合同与 store 文件即可，不修改数据库或既有偏好。

## 3. Slice 2：Power blocker manager 与生命周期（红 -> 绿）

1. 先用注入的 store/powerSaveBlocker 写 manager 行为测试：默认关闭、启动恢复、单 ID、相同值 no-op、启停、写失败回滚、rollback 失败显式聚合、dispose。
2. 实现只持有一个 `prevent-app-suspension` blocker ID 的 manager。
3. 在 `main.ts` 的 `app.whenReady` 阶段读取并应用设置，注入 `ipcContext` 后才创建窗口。
4. 将 `dispose()` 接入第一次 `before-quit`，保持现有 sidecar 关闭流程幂等。

验证：

```bash
bun run --filter @agent-collab/desktop test:run -- runtime-settings-manager
bun run --filter @agent-collab/desktop typecheck
```

风险与回滚：`main.ts` 是启动/退出热点；任何初始化或退出回归先回滚组装代码，保留已测试的独立 manager，不放宽错误边界。

## 4. Slice 3：oRPC、action 与设置 UI（红 -> 绿）

1. 扩展 `ipcContext`，新增 runtime-settings router handlers 并加入 router；handler 输入使用共享 schema。
2. 新增 Renderer action，get/update 返回值均再次使用共享 schema parse。
3. 扩展 SettingsSwitch 的 disabled/loading 语义与样式；pending 时在轨道内部显示现有 Spinner、隐藏 thumb，并支持 `aria-busy` 与 `motion-reduce:animate-none`，不改变静止状态外观合同。
4. 新增 GeneralSettingsSection：“运行时”卡片、开关、说明、Switch 内 loading、持久错误、精确重试、稳定 toast ID；不显示“正在开启/正在关闭”正文。
5. 在 `settings-shell.tsx` 仅将现有“通用”占位内容替换为真实分区，不新增导航项，不修改其他占位分区。

验证：

```bash
bun run --filter @agent-collab/desktop test:run -- runtime-settings general-settings settings-shell
bun run --filter @agent-collab/desktop typecheck
```

风险与回滚：UI 只消费 action 的确认结果；若 UI 失败，回滚 General section 挂载不会影响 main 默认关闭行为。

## 5. Slice 4：真实打包与重启闭环

1. 在 packaged E2E 使用独立临时 userData：首次进入“通用”断言关闭。
2. 开启后断言 toast、开关和 version 1 文件；完整关闭应用。
3. 同 userData 重启，断言开关恢复开启；关闭后断言文件更新。
4. 复用现有精确 packaged launch/close helper；不得用 dev server、mock IPC 或 Electron 欢迎页替代。
5. 按项目规则先运行 `agent-browser --help`；若 Electron 连接能力不可用，显式记录错误，再执行真实 packaged Playwright。

验证：

```bash
agent-browser --help
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

## 6. 全量检查与提交

- [x] `bun run --filter @agent-collab/contracts test`
- [x] `bun run --filter @agent-collab/contracts typecheck`
- [x] `bun run --filter @agent-collab/desktop test`
- [x] `bun run --filter @agent-collab/desktop typecheck`
- [x] `bun run --filter @agent-collab/desktop package`
- [x] 真实 packaged runtime settings E2E：默认关闭、开启写盘、完整重启恢复、关闭后再次重启 1/1 通过。
- [x] `bun run check`
- [x] `bun run check:public-hygiene`
- [x] `git diff --check`
- [x] 检查无本任务残留 Electron/sidecar 进程，且只包含本任务文件。
- [x] 已用 `trellis-update-spec` 记录 desktop runtime settings 合同。
- [x] 使用项目批准 noreply identity 创建简洁中文提交 `c4ff48a`；未 push。

## 7. 最终验证记录

- Contracts：113/113 tests 通过。
- Desktop：406/406 tests 通过。
- Desktop package 与新增 runtime settings packaged E2E 通过。
- 最终 `bun run check`、lint、全工作区 typecheck/test、format、public hygiene、`git diff --check` 全部通过。
- 独立 `trellis-check` 自修三处边界：filesystem raw cause 路径泄漏、未确认 blocker ID 丢失、rollback 失败提示歧义；相关回归测试均通过。
- 完整 5-test packaged E2E 中，既有真实公网 Feed 正文断言在 `app.test.ts:166` 超时，结果为 3 passed / 1 failed / 1 did not run；新增 runtime E2E 在同轮通过，失败路径未被本任务修改，未改写无关断言掩盖该外部不稳定性。
