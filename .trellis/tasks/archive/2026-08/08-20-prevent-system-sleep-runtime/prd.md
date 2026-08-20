# 运行时防止系统休眠

## Goal

为桌面应用增加一个可持久化设置：用户启用后，只要 Agent Collab 桌面应用仍在运行，就阻止操作系统自动休眠，从而避免本地任务因主机休眠而中断；用户关闭设置或应用退出后，不再持有防休眠请求。

## Background

- 用户明确要求在当前项目中增加“运行时防止系统休眠”设置，让电脑保持唤醒。
- 用户已确认新安装、升级后尚无持久化值时默认关闭。
- 设置页已有“通用”分区元数据，但当前除“外观”外仍渲染占位内容（`packages/desktop/src/components/settings/settings-shell.tsx:24`、`packages/desktop/src/components/settings/settings-shell.tsx:44`）；现有设置行与开关可直接复用。
- Electron 生命周期由主进程 `packages/desktop/src/main.ts:167` 所有，退出清理由 `packages/desktop/src/main.ts:232` 协调；现有 oRPC router 与 IPC context 分别位于 `packages/desktop/src/ipc/router.ts:18` 和 `packages/desktop/src/ipc/context.ts:8`。
- 当前仓库没有防休眠实现。Electron 官方 `powerSaveBlocker` 只允许在 Main process 使用；`prevent-app-suspension` 保持系统活动但允许显示器按系统策略关闭，符合“防止系统休眠”而非“屏幕常亮”的需求。

## Requirements

- R1：设置页提供语义清晰、可键盘操作的“运行时防止系统休眠”开关，并说明其生效边界。
- R2：开关状态持久化；重启桌面应用后恢复用户上次选择。
- R3：开启时，桌面运行时向操作系统申请阻止自动休眠；关闭时立即释放该申请。
- R4：应用启动时根据持久化状态恢复防休眠行为，应用退出时不遗留外部常驻进程或独立系统配置。
- R5：失败必须显式暴露，不得用仅更新 UI、模拟成功或吞掉运行时错误的方式降级。
- R6：实现遵守桌面渲染进程与主进程现有边界，跨边界数据沿用仓库已有契约与 IPC 模式。
- R7：新安装、升级后尚无持久化值或持久化文件不存在时，该设置默认为关闭。
- R8：本设置只阻止系统因空闲进入休眠，不强制屏幕常亮；用户手动睡眠、关机或应用进程退出仍由操作系统正常处理。
- R9：保存期间不在卡片中显示“正在开启”或“正在关闭”等可见状态文字；pending 反馈收敛到 Switch 内部的轻量 loading 动画，同时保留不可重复点击和无障碍忙碌语义。

## Observable Behavior Slices

### Slice 1：默认状态与启动恢复

- 公开接口：主进程 runtime-settings manager 的 `initialize()` / `getSettings()`。
- 输入或动作：启动时读取不存在、合法或损坏的版本化设置文件。
- 预期结果：文件不存在时返回 `{ preventSystemSleep: false }` 且不启动 blocker；合法开启值启动一个 `prevent-app-suspension` blocker；损坏或不可读文件使初始化显式失败。
- Mock 边界：单测只注入文件存储与 Electron power blocker 窄接口；打包 E2E 使用真实用户数据目录和真实应用重启。

### Slice 2：开启、关闭与事务一致性

- 公开接口：runtime-settings manager 的 `updateSettings()`。
- 输入或动作：将已确认状态从关闭切换为开启、从开启切换为关闭，或重复提交相同值。
- 预期结果：仅发生一次对应 blocker 启停并原子写入设置；相同值不创建重复 blocker；写入失败时恢复先前运行时状态并抛出带上下文错误。
- Mock 边界：单测注入可控 store 与 power blocker；不模拟成功结果，不吞掉 start/stop/write 失败。

### Slice 3：设置 UI

- 公开接口：Renderer `getRuntimeSettings()` / `setRuntimeSettings()` action 与“通用”设置分区。
- 输入或动作：进入设置页“通用”，通过鼠标或键盘切换开关。
- 预期结果：初始读取前和保存中禁止并发切换；pending 时 Switch 内显示 loading，不在卡片下方显示“正在开启/正在关闭”；只有主进程确认后才更新开关与成功 toast；失败保留最后确认状态、显示真实错误并提供精确重试。
- Mock 边界：组件测试只 mock action；action 测试验证 IPC 返回值再次经过共享 schema 解析。

### Slice 4：退出与完整重启

- 公开接口：Electron `before-quit` 生命周期与打包应用设置页。
- 输入或动作：开启后退出应用，再使用同一用户数据目录启动。
- 预期结果：退出阶段停止当前 blocker 但保留开启偏好；重启后重新启动一个 blocker，设置页显示开启；关闭后再次重启不启动 blocker。
- Mock 边界：manager 生命周期用单测验证 blocker 调用；持久化与 UI 恢复由真实 `app.asar` E2E 验证。

## Acceptance Criteria

- [x] AC1：用户可在设置页开启该选项，界面状态与实际桌面运行时状态一致。
- [x] AC2：开启后，桌面主进程持有一个有效的系统防休眠阻止器；重复开启不会产生重复阻止器。
- [x] AC3：关闭后，已有阻止器被停止；重复关闭安全且不会残留防休眠状态。
- [x] AC4：开启设置后退出并重新启动应用，开关仍为开启且主进程重新持有防休眠阻止器。
- [x] AC5：没有持久化值时，设置页显示关闭且主进程不启动防休眠阻止器。
- [x] AC6：读取、保存或 Electron blocker 操作失败时，不把 UI 或磁盘误报为新状态；错误保持可见并可按原目标重试。
- [x] AC7：单元测试覆盖契约、设置持久化、启动恢复、开启/关闭、幂等、失败回滚和 UI 状态；真实打包 E2E 覆盖默认关闭与重启恢复。
- [x] AC8：相关包级检查、真实 desktop package/E2E、`bun run check` 与 `git diff --check` 通过。
- [x] AC9：读取或保存 pending 时，Switch 内部显示 loading 且不可点击；“正在开启/正在关闭”不作为可见正文出现，并在 `prefers-reduced-motion` 下停止旋转而不丢失忙碌语义。

## Out of Scope

- 不修改操作系统全局睡眠设置。
- 不启动或管理 `caffeinate` 等外部常驻进程。
- 不按单个任务运行状态自动启停；本次设置以桌面应用运行期为生效边界。
- 不阻止显示器按系统策略关闭，也不覆盖用户主动触发的睡眠、关机或重启。
