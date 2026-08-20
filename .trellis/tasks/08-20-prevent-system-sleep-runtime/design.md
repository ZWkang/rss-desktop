# 运行时防止系统休眠技术设计

## 1. 设计目标

以最小桌面闭环实现一个默认关闭、可持久化且真实驱动操作系统电源断言的设置。Renderer 只表达用户意图与已确认状态，Electron Main process 是设置文件、`powerSaveBlocker` ID 和应用生命周期的唯一 owner。

## 2. 边界与职责

| 层 | 职责 | 不负责 |
| --- | --- | --- |
| `@agent-collab/contracts` | 定义严格的 runtime settings IPC 输入/输出 schema 与推导类型 | 文件路径、Electron blocker ID |
| Main runtime-settings store | 从 `app.getPath('userData')` 下读取/原子写入 version 1 JSON | UI 状态、localStorage |
| Main runtime-settings manager | 初始化、事务式更新、blocker 幂等启停、退出释放 | 直接渲染反馈 |
| Desktop oRPC | 暴露 `getSettings` / `updateSettings`，在 handler 输入边界校验 | 绕过 manager 直接操作 Electron |
| Renderer action | 调用类型化 oRPC，并对返回的 `unknown` 再做共享 schema parse | 保存第二份偏好 |
| “通用”设置分区 | 展示已确认状态、pending、错误、精确重试与 toast | 乐观宣称保存成功 |

现有 preload 只负责建立 oRPC MessagePort；本功能复用该链路，不新增直接 `ipcRenderer.invoke` bridge，也不扩大 `window.agentCollab`。

## 3. 数据合同与存储

跨进程公开值：

```ts
type DesktopRuntimeSettings = {
  preventSystemSleep: boolean;
};
```

主进程持久化文件：

```json
{
  "version": 1,
  "preventSystemSleep": false
}
```

- 路径由运行时派生为 `path.join(app.getPath('userData'), 'runtime-settings.json')`，不进入 Renderer、日志或错误文案。
- 文件不存在是明确的首次运行状态，返回默认关闭且不立即创建文件。
- 文件存在但 JSON、version、字段或类型无效时显式失败，不能静默重置。
- 写入复用 `writeUtf8FileAtomically()`，临时文件成功 sync/close 后 rename；失败保留旧目标文件并脱敏路径。

## 4. Power blocker 控制

使用 Electron Main process 的 `powerSaveBlocker.start('prevent-app-suspension')`：保持系统活动，但允许显示器关闭。官方文档：<https://www.electronjs.org/docs/latest/api/power-save-blocker>。

manager 只保存一个 blocker ID：

- `false -> true`：若当前无有效 ID，启动并验证 `isStarted(id)`；保存该 ID。
- `true -> true`：返回当前已确认设置，不创建第二个 ID。
- `true -> false`：停止已保存 ID；确认停止后清空 ID。
- `false -> false`：no-op。
- `dispose()`：只停止 blocker，不改写持久化偏好，使下次启动可恢复用户选择。

不使用 `prevent-display-sleep`，因为本需求不要求屏幕常亮；不使用 `caffeinate` 或操作系统全局设置，避免外部进程和不可逆配置。

## 5. 生命周期与数据流

### 5.1 启动

```text
app.whenReady
  -> 创建 runtime settings store/manager
  -> manager.initialize()
      -> 读取并解析设置文件
      -> 根据 preventSystemSleep 同步 powerSaveBlocker
  -> 注入 ipcContext
  -> setup oRPC / createWindow
```

初始化失败沿用当前应用初始化错误路径：记录明确上下文并 `app.exit(1)`，不打开一个宣称已启用但实际未生效的窗口。

### 5.2 用户更新

```text
GeneralSettingsSection
  -> runtime-settings action
  -> oRPC handler parse input
  -> manager.updateSettings(next)
      -> 将 blocker 切到目标状态
      -> 原子写入 version 1 文件
      -> 返回已确认公开设置
  -> action parse output
  -> UI 更新已确认状态 / toast
```

若文件写入失败，manager 将 blocker 恢复到旧状态；若恢复也失败，抛出包含 primary 与 rollback 上下文的聚合错误，不能报告旧状态已完整恢复。

### 5.3 退出

第一次 `before-quit` 进入关闭流程时调用 `dispose()`，然后继续现有 sidecar 停止流程。第二次由 `app.quit()` 触发的事件保持幂等。进程退出本身仍是最终操作系统清理边界。

## 6. UI 状态机

```text
loading -> confirmed(false | true)
loading -> read-error -> retry loading
confirmed -> saving(target) -> confirmed(target)
confirmed -> saving(target) -> write/runtime-error -> confirmed(previous) -> retry target
```

- 开关置于现有“通用”分区的“运行时”卡片。
- 文案明确“应用运行期间保持系统唤醒，显示器仍可按系统设置关闭”。
- loading/saving 时开关 disabled，防止并发交错；键盘交互沿用 `role="switch"`，并用 `aria-busy` 表达忙碌状态。
- 不显示“正在开启/正在关闭”正文；pending 只在 Switch 轨道内用现有 Spinner 做 1 秒线性旋转，隐藏 thumb 但保留最后确认的 track 状态。
- 动效只承担功能反馈，使用已有 `animate-spin`，不新增动画依赖或自定义 keyframes；`motion-reduce:animate-none` 下停止旋转，静态 spinner 与 `aria-busy` 继续表达等待。
- 成功使用现有稳定 preference toast ID，连续成功不会堆叠。
- 错误在内容区保持可见并提供精确重试；toast 只作为即时提醒。

## 7. 一致性与失败处理

| 失败点 | 结果 |
| --- | --- |
| 首次读取 `ENOENT` | 明确默认关闭，不启动 blocker |
| 其他读取错误或非法文件 | 初始化失败；不伪造默认值 |
| blocker start/stop 失败 | 不写磁盘；返回真实错误 |
| 原子写入失败 | 回滚 blocker 到先前状态；UI 保持先前确认值 |
| IPC 返回非法 | action schema parse 失败；UI 保持先前确认值 |
| 退出 stop 失败 | 显式记录关闭失败并以非零方式终止；不吞错 |

## 8. 兼容、迁移与回滚

- 新文件不存在即代表默认关闭，因此无需迁移已有 localStorage 或数据库。
- version 1 strict schema 为后续字段扩展提供显式升级点；本任务不提前设计未知版本迁移。
- 回滚代码后，新文件不会被旧版本读取，不影响现有数据库和 Renderer 偏好。
- 不修改根 `design.md`、数据库 schema、Server、CLI 或 MCP。

## 9. 验证策略

- Contracts：合法布尔设置通过，缺字段、额外字段和非布尔值拒绝。
- Store：缺文件默认关闭；合法文件读取；损坏文件与原子写错误显式失败。
- Manager：启动恢复、单 blocker、重复值 no-op、启停、写失败回滚、dispose 不改偏好。
- IPC/action：输入解析、context 未初始化失败、输出再次 parse。
- Component：读取、鼠标/键盘切换、Switch 内 pending spinner、无可见 pending 文案、reduced-motion、成功、失败与精确重试。
- Packaged E2E：真实 `app.asar` 与临时 userData 验证默认关闭、开启写入、退出重启恢复、再关闭。

## 10. 技术取舍

- 选择 Main process JSON 而非 Renderer localStorage：主进程必须在窗口创建前恢复 blocker，不能依赖 Renderer 启动后回传。
- 选择现有 oRPC 而非新增 preload 方法：保持单一类型化 IPC 通路和 action parse 边界。
- 选择独立 manager 而非把状态直接写进 `main.ts`：可注入窄接口测试真实启停语义，同时让 `main.ts` 只负责组装生命周期。
- 选择应用启动即恢复而非按任务运行自动启停：与用户确认的设置语义一致，也避免引入任务调度耦合。
