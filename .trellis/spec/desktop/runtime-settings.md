# 桌面运行时设置与系统唤醒

## 1. Scope / Trigger

- 触发条件：新增或修改由 Electron Main process 在窗口创建前恢复、运行期间持续生效、退出时释放的桌面设置。
- 当前实现：`preventSystemSleep` 默认关闭；开启后只在应用进程存活期间阻止系统因空闲进入休眠，显示器仍可按系统策略关闭。
- Main process 是设置文件、blocker ID 和生命周期的唯一 owner；Renderer 只持有最后一次 IPC 确认值。

## 2. Signatures

```ts
const desktopRuntimeSettingsSchema = z
  .object({ preventSystemSleep: z.boolean() })
  .strict();

type RuntimeSettingsManager = {
  initialize(): Promise<DesktopRuntimeSettings>;
  getSettings(): DesktopRuntimeSettings;
  updateSettings(next: DesktopRuntimeSettings): Promise<DesktopRuntimeSettings>;
  dispose(): Promise<void>;
};
```

- oRPC：`runtimeSettings.getSettings()`、`runtimeSettings.updateSettings({ preventSystemSleep })`。
- 文件：`path.join(app.getPath('userData'), 'runtime-settings.json')`。
- Electron：`powerSaveBlocker.start('prevent-app-suspension')`、`isStarted(id)`、`stop(id)`。

## 3. Contracts

持久化文档严格为：

```json
{
  "version": 1,
  "preventSystemSleep": false
}
```

- 文件不存在是首次运行的合法状态：返回默认关闭且不创建文件。
- 文件存在时必须严格校验 version、字段和类型；未知版本、缺字段、额外字段或损坏 JSON 都显式失败。
- 写入复用原子文件 helper；blocker 切换成功后才写文件，写失败必须尝试恢复原运行时状态。
- manager 只持有一个 blocker ID。验证/清理失败时不能丢失仍可能活动的 ID；重试先用 `isStarted()` 复用活动 ID，或清除已失效 ID 后再启动。
- `dispose()` 只释放 blocker，不改持久化值，使完整重启恢复用户选择。
- Renderer action 必须再次 parse IPC 返回值；UI 只在成功响应后更新 confirmed state。
- 文件系统错误的公开 message 与完整 Error inspection 都不得暴露 `userData` 绝对路径。安全边界不能把含路径的 raw filesystem error 保留为 `cause`。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 设置文件 `ENOENT` | 默认 `{ preventSystemSleep: false }`，不启动 blocker |
| 其他读取错误或非法文档 | 初始化失败，应用走现有非零退出路径 |
| blocker start 抛错、ID 非法或 `isStarted(id) === false` | 不写文件；尝试清理并保留可重试的 ID 事实 |
| blocker stop 后仍为 started | 不写目标值；抛出停止失败 |
| 原子写入失败、运行时回滚成功 | confirmed 值不变；错误明确说明已恢复 |
| 原子写入与回滚同时失败 | confirmed 值不变；错误同时保留 primary/rollback 上下文，UI 不宣称实际运行时已恢复 |
| IPC 返回非法 | action schema parse 失败；UI 保留 confirmed 值 |
| 读取或保存 pending | Switch disabled + `aria-busy`；轨道内 spinner；无可见“正在开启/关闭”正文 |
| `prefers-reduced-motion: reduce` | spinner 停止旋转，静态图形与 `aria-busy` 仍表达等待 |

## 5. Good / Base / Bad Cases

- Good：用户开启后只产生一个 `prevent-app-suspension` blocker；保存为 version 1 文件；完整退出释放，重启后重新持有一个 blocker。
- Base：首次运行无文件，开关显示关闭；用户不操作时不写文件、不改变系统全局睡眠配置。
- Bad：损坏文件、权限失败、Electron start/stop/verify 失败全部显式暴露；UI 不乐观翻转、不返回模拟成功、不启动外部 `caffeinate`。
- Bad：cleanup 失败时丢弃 blocker ID 会造成无法释放或重复 blocker；raw `Error.cause` 会绕过 message 脱敏重新泄漏路径。

## 6. Tests Required

- Contracts：合法布尔值通过；缺字段、非布尔值与额外字段拒绝。
- Store：缺文件默认关闭；version 1 读写；损坏/未知版本失败；原子写；`String(error)` 与深度 inspect 均不含绝对路径。
- Manager：初始化前拒绝读取；默认关闭；启动恢复；单 ID 幂等；启停验证；写失败回滚；primary + rollback 双失败；cleanup 失败后的 ID 复用/清理；dispose 不改偏好。
- IPC/action：handler 输入与 action 输出分别 parse；context 未注入时显式失败。
- Component：初始读取、鼠标/键盘切换、confirmed track、Switch 内 spinner、`aria-busy`、reduced-motion class、无可见 pending 文案、错误与精确重试。
- Package E2E：真实 `app.asar` 与独立 userData 覆盖默认关闭、开启写盘、完整重启恢复、关闭后再次重启。

## 7. Wrong vs Correct

### Wrong

```ts
// Renderer localStorage 无法在 Main 创建窗口前恢复系统行为。
localStorage.setItem('prevent-sleep', 'true');

// cleanup 失败后丢弃 ID，后续可能重复创建且无法释放。
const id = powerSaveBlocker.start('prevent-app-suspension');
powerSaveBlocker.stop(id);

// message 虽脱敏，raw cause 仍会在日志展开时暴露绝对路径。
throw new Error(safeMessage, { cause: fileSystemError });
```

### Correct

```ts
const settings = await store.readSettings();
await manager.initialize();

// Manager 持有并验证唯一 ID；只有 stop + isStarted 确认后才清空。
await manager.updateSettings({ preventSystemSleep: true });

// Store 边界只抛出脱敏错误，不保留包含 userData 的 raw cause。
throw new Error(`保存运行时设置失败：${safeMessage}`);
```
