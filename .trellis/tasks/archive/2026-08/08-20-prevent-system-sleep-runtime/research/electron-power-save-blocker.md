# Electron powerSaveBlocker 调研

## 官方证据

来源：Electron 官方文档 <https://www.electronjs.org/docs/latest/api/power-save-blocker>（检索日期：2026-08-20）。

- `powerSaveBlocker` 只在 Main process 使用。
- `start('prevent-app-suspension')` 阻止应用被暂停并保持系统活动，但允许显示器关闭。
- `start('prevent-display-sleep')` 同时保持系统和显示器活动，优先级更高。
- `start()` 返回 blocker ID；`stop(id)` 停止指定 blocker；`isStarted(id)` 查询状态。

## 对本任务的结论

- 用户要求的是防止系统休眠，不是屏幕常亮，因此使用 `prevent-app-suspension`。
- Main process 必须独占 blocker ID，开启/关闭和应用退出都通过同一个 manager 管理。
- Renderer 不能导入 Electron；它只能通过现有 oRPC action 获取和更新已确认设置。
