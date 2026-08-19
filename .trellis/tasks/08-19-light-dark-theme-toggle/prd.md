# 实现浅色与深色主题切换

## Goal

让用户可以从现有桌面设置页真实切换界面明暗主题，并在重启后恢复已保存的偏好，而不是只改变设置控件自身的临时状态。

## Background

- `packages/desktop/src/styles/global.css` 已定义 `:root` 浅色 token、`.dark` 深色 token 和 Tailwind `dark` variant，无需新建视觉系统。
- `packages/desktop/src/ipc/theme/` 已通过 Electron `nativeTheme` 提供读取、设置和二态切换能力；`packages/desktop/src/actions/theme.ts` 已负责 localStorage 持久化及根元素 `.dark` class 更新。
- `packages/desktop/src/app.tsx` 会在应用启动时调用 `syncWithLocalTheme()` 恢复主题。
- 首页 `ToggleTheme` 已接入二态快捷切换；设置页 `AppearanceSection` 的“系统 / 浅色 / 深色”目前只有组件内 `useState('system')`，不会读取、保存或应用真实主题。
- 设置页骨架任务明确把“主题真的生效”排除在当时范围之外，本任务负责补齐该行为。
- 当前主题链路尚无针对 action、设置控件或 IPC 的主题测试。

## Requirements

- R1：设置页外观模式必须显示当前已保存的主题偏好，而不是每次固定显示“系统”。
- R2：用户选择外观模式后，应用必须立即应用真实主题并持久化选择。
- R3：主题选择失败必须显式可见，不能只更新控件或伪装保存成功；失败后控件保留最后一次已确认模式。
- R4：应用重启后必须恢复上次选择；没有保存值时使用“系统”。
- R5：继续复用现有 theme action、IPC、CSS token 和 `SegControl`，不新增平行主题实现。
- R6：主题状态和交互必须具备可访问名称与选中状态，支持现有分段控件的键盘交互。
- R7：保留用户确认的“系统 / 浅色 / 深色”三态；选择“系统”后，系统外观在应用运行期间变化时，Renderer 必须同步更新明暗 class，持久化偏好仍保持 `system`。
- R8：设置页现有静态“已保存 12:04”不得被当成主题保存结果；主题成功与失败反馈必须来自真实 action 结论。

## Acceptance Criteria

- [x] AC1：进入设置页时，“外观模式”准确选中已保存的 `system`、`light` 或 `dark` 值。
- [x] AC2：选择“浅色”会移除根元素 `.dark`，选择“深色”会添加 `.dark`，并把对应模式保存到既有 localStorage key。
- [x] AC3：主题设置失败时显示包含真实错误上下文的可见反馈，控件回到最后一次已确认模式。
- [x] AC4：重新加载 Renderer 后恢复已保存模式；无保存值时选择并应用系统模式。
- [x] AC5：现有首页“切换主题”快捷按钮继续可用，且不会引入第二套持久化键或主题类型。
- [x] AC6：选择“系统”后模拟系统明暗变化，根元素 `.dark` 随实际系统外观更新，localStorage 仍保存 `system`。
- [x] AC7：设置控件的真实成功/失败状态不显示固定时间或与 action 结论矛盾的保存提示。
- [ ] AC8：Desktop 主题相关单测、包级 typecheck 和项目质量门通过。主题回归、typecheck、lint、format、residue 与 diff check 已通过；完整测试、package 和 E2E 被当前 sidecar runtime 签名失败阻断。

## Behavior Slices

### B1 · 读取并呈现已保存偏好

- Public interface：`getCurrentTheme()` 与 `AppearanceSection` 的“外观模式”分段控件。
- Input / action：进入设置页，localStorage 分别保存 `system`、`light` 或 `dark`；另覆盖无保存值。
- Expected outcome：控件选中对应模式；无保存值时选中 `system`，根元素最终反映 Electron 返回的实际明暗状态。
- Mock boundary：action 单测只 mock `ipc.client.theme`，使用真实 jsdom localStorage 与 `document.documentElement`；组件单测 mock theme action，不 mock `SegControl`。

### B2 · 成功切换并持久化

- Public interface：`setTheme(mode)` 与 `AppearanceSection` 的三个模式按钮。
- Input / action：用户从当前已确认模式选择另一个模式。
- Expected outcome：调用一次真实 theme action；成功后控件切换、根元素 class 与实际明暗一致、localStorage 写入所选模式，并展示来源于本次成功结论的保存状态。
- Mock boundary：action 单测在 IPC 边界返回明确 boolean；组件单测只验证调用、已确认 UI 状态与真实成功反馈，不伪造产品运行路径。

### B3 · 切换失败保留已确认状态

- Public interface：`AppearanceSection`。
- Input / action：theme action reject，并携带可识别错误信息。
- Expected outcome：控件保留最后一次已确认模式，显示包含错误上下文的可见反馈，不写入伪成功状态。
- Mock boundary：仅让 action mock reject；使用真实用户点击、DOM 查询与 toast 调用断言。

### B4 · 跟随系统运行期变化

- Public interface：App 级主题同步订阅与根元素 `.dark` class。
- Input / action：已保存模式为 `system`，系统 `prefers-color-scheme` 在应用运行期间变化。
- Expected outcome：根元素 class 跟随变化；持久化值仍为 `system`；取消订阅后不再更新。
- Mock boundary：只 mock `matchMedia` 事件源和 theme IPC，不 mock classList 或 localStorage。

## Out of Scope

- 强调色、高对比度、正文字号和界面密度的真实持久化或应用。
- 新增主题配色、重设计设置页布局或修改根 `design.md`。
- 改变现有首页快捷按钮的产品语义。
