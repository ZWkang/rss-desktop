# 主题偏好一致性合同

## 1. Scope / Trigger

- 触发条件：修改 `nativeTheme` IPC、Renderer theme action、设置页外观模式、启动恢复、系统主题监听或 `.dark` / `color-scheme` 同步。
- 目标：`system | light | dark` 选择在 Electron、localStorage 与 Renderer DOM 之间保持一致；失败不能伪装成保存成功。

## 2. Signatures

```ts
type ThemeMode = 'system' | 'light' | 'dark';

getCurrentTheme(): Promise<{ local: ThemeMode | null; system: ThemeMode }>;
setTheme(newTheme: ThemeMode): Promise<void>;
toggleTheme(): Promise<void>;
syncWithLocalTheme(): Promise<void>;
subscribeToSystemTheme(): () => void;
```

```ts
ipc.client.theme.getCurrentThemeMode(): Promise<ThemeMode>;
ipc.client.theme.setThemeMode(mode: ThemeMode): Promise<boolean>;
ipc.client.theme.toggleThemeMode(): Promise<boolean>;
```

- 持久化键：`agent-collab:theme`，值只能是 `ThemeMode`。
- DOM：有效暗色状态必须同时设置 `html.dark` 与 `html.style.colorScheme = 'dark'`；浅色对应移除 `.dark` 并设置 `colorScheme = 'light'`。

## 3. Contracts

- `nativeTheme` 只由 main-process IPC handler 修改；Renderer 组件只能调用 theme action。
- `setTheme` 与 `toggleTheme` 在修改前读取并校验旧 `nativeTheme.themeSource`，应用新主题后才写 localStorage 和 DOM。
- 每个 IPC boolean 结果必须在 action 边界运行时解析。apply/toggle 已产生 nativeTheme 副作用但返回值 malformed 时，action 必须补偿回旧 source；补偿失败或补偿结果仍 malformed 时报告包含原错误与恢复错误的双重上下文。
- Electron 已应用新主题但 localStorage 写入失败时，action 必须把 `nativeTheme` 补偿回旧模式，并用补偿结果恢复 DOM；补偿失败时同时报告存储错误与补偿错误。
- 设置页只在 action 完成后更新已确认选中值。pending 期间禁用整个模式 fieldset；失败保留旧选中值，显示真实错误和可执行重试。成功使用短暂 toast，并与同页外观偏好复用稳定 ID `desktop-preference-success`，连续调整只更新同一条反馈。
- 未保存偏好时启动为 `system`。App 生命周期内订阅 `prefers-color-scheme: dark`，仅当持久化值缺失或为 `system` 时更新 DOM；卸载必须取消订阅。
- 非法持久化值在显式读取时通过 schema 报错；系统主题事件不得把非法值静默解释为 `system`，也不得因此抛出未处理异常。
- 首页快捷按钮继续把结果保存为显式 `light` 或 `dark`，不改变为三态循环。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| IPC 返回非法模式 | schema parse 失败，偏好不更新 |
| localStorage 中模式非法 | 设置页显示读取错误，可用“系统模式”显式覆盖 |
| `setThemeMode` / `toggleThemeMode` 失败 | 原存储、DOM 和已确认控件状态不变，错误可见 |
| apply/toggle 返回 malformed boolean、补偿成功 | 恢复旧 nativeTheme 与 DOM，原存储不变，抛出“已恢复原主题”的边界错误 |
| apply/toggle 返回 malformed boolean、补偿失败或 malformed | 抛出同时包含解析与恢复上下文的错误，不报告成功 |
| Electron 成功、localStorage 写失败、补偿成功 | 恢复旧 nativeTheme 与 DOM，抛出“已恢复原主题”的错误 |
| Electron 成功、localStorage 写失败、补偿失败 | 抛出同时包含存储与恢复上下文的错误，不报告成功 |
| `system` 下系统明暗变化 | 只更新 `.dark` 与 `color-scheme`，持久化值仍为 `system` |
| 显式 `light` / `dark` 或非法值下系统变化 | 不改 DOM，不改持久化值 |
| 组件卸载后异步结果返回 | 不更新 state，不发送成功或失败 toast |
| 连续切换主题或外观偏好 | 成功 toast 复用 `desktop-preference-success`，页面中只保留最新一条偏好反馈 |

## 5. Good / Base / Bad Cases

- Good：用户选择深色，IPC、`agent-collab:theme`、`html.dark` 和 `color-scheme` 一次确认后全部一致；重启仍为深色。
- Base：首次启动没有 key，保存为 `system`；系统主题运行期变化只更新有效明暗表现。
- Bad：先乐观高亮“深色”，再等待 IPC；失败后控件与实际主题分裂。
- Bad：吞掉 localStorage 错误、保留已改变的 nativeTheme，或用固定“已保存 12:04”覆盖真实结果。

## 6. Tests Required

- Action：三种合法值读取；非法值拒绝；light/dark 应用与持久化；IPC 失败零副作用。
- Action：localStorage 写失败与 malformed IPC boolean 各自覆盖补偿成功、补偿失败和 malformed 补偿结果；断言错误上下文、IPC 调用顺序、DOM 和存储状态。
- Action：system 模式 `matchMedia` 变化、显式模式忽略、非法值忽略、unsubscribe 后不再更新。
- Component：三态/无值回显；pending 不乐观切换且阻止并发；成功保存使用稳定 toast ID；失败保留已确认值并可重试；读取失败可显式覆盖为 system；卸载后迟到结果失效。
- App：挂载时订阅并同步偏好，卸载时执行 cleanup。

## 7. Wrong vs Correct

### Wrong

```ts
const isDark = await ipc.client.theme.setThemeMode(nextTheme);
localStorage.setItem('agent-collab:theme', nextTheme);
document.documentElement.classList.toggle('dark', isDark);
// 存储失败时 nativeTheme 已改变，且没有恢复或完整错误上下文。
```

### Correct

```ts
const previousTheme = themeModeSchema.parse(await ipc.client.theme.getCurrentThemeMode());
const isDark = await ipc.client.theme.setThemeMode(nextTheme);

try {
  localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, nextTheme);
} catch (storageError) {
  const restoredIsDark = await ipc.client.theme.setThemeMode(previousTheme);
  updateDocumentTheme(restoredIsDark);
  throw new Error(`保存主题偏好失败，已恢复原主题：${formatError(storageError)}`);
}

updateDocumentTheme(isDark);
```
