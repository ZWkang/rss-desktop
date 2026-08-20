# Renderer 外观偏好一致性合同

## 1. Scope / Trigger

- 触发条件：修改强调色、高对比度、阅读正文字号、工作台密度、外观实时预览、启动恢复或对应 CSS token。
- 这四项是 Renderer-only 偏好；不得为它们新增 Electron IPC、服务端同步或 `@agent-collab/contracts` 占位类型。
- 明暗主题仍由[主题偏好一致性合同](./theme-preferences.md)拥有；外观 token 必须与 `.dark` 组合，不能改写 `nativeTheme` 语义。

## 2. Signatures

```ts
type AppearancePreferences = {
  version: 1;
  accent: 'terracotta' | 'cool-blue' | 'teal' | 'amber' | 'rose';
  highContrast: boolean;
  bodyFontSizePx: number; // integer, 14..24
  density: 'compact' | 'default' | 'relaxed';
};

getAppearancePreferences(): AppearancePreferences;
syncAppearancePreferences(): AppearancePreferences;
setAppearancePreferences(next: AppearancePreferences): AppearancePreferences;
```

- 持久化键：`LOCAL_STORAGE_KEYS.APPEARANCE`，值为严格校验的 version 1 JSON。
- DOM：`html[data-accent]`、`html[data-high-contrast]`、`html[data-density]` 与 inline `--reader-font-size`。

## 3. Contracts

- 默认值为陶土、普通对比、`17px`、默认密度；首次启动应用这些 DOM 值，但不为了默认值主动创建 localStorage 记录。
- `getAppearancePreferences()` 对 localStorage 读取、JSON 解析或 schema 校验失败都原样显式抛错，不改写坏值。
- `setAppearancePreferences()` 只接受完整对象：先保存根 DOM 快照，应用新值，再写 storage；写失败恢复属性存在性和 inline CSS 原值后抛出带原始上下文的错误。
- React 组件只持有已确认对象。action 成功后才能更新控件和预览；成功反馈使用短暂 toast，并与主题偏好复用稳定 ID `desktop-preference-success`，连续调整只更新同一条反馈。失败保留旧对象并提供精确重试。
- 五种强调色在 light/dark 下都同时定义 `--primary`、`--primary-foreground`、`--ring`；dark selector 必须覆盖 light selector。高对比只覆盖中性 token，不能覆盖强调色。
- 正文字号只由 `.entry-article` 与 `.appearance-preview-body` 消费；密度只由 `.entry-list-item-content`、条目行控件 inset、`.source-list-item`、`.reader-content-card` 和预览列表消费。
- 完整正文字号组必须位于标准 `SettingsRow` 的右侧 control slot，并使用 `w-56`（`224px`）；左侧只保留“正文字号”标签与说明，不能让 Slider 改写整行 grid 或横跨排版卡。
- 默认 `1180px` 桌面窗口必须显示设置与 sticky 预览双栏；低于 Tailwind `lg` 时收敛为控件在前、预览在后的单列。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| key 缺失 | 返回并应用默认值，不写 storage |
| JSON 损坏、未知 version/枚举、字号越界或非整数 | 显式抛错；storage 与 DOM 不变 |
| localStorage 读取失败 | 启动 toast 与设置页错误可见；允许用户明确恢复默认 |
| localStorage 写入失败 | 恢复完整旧 DOM，保留旧 storage 和已确认 React state，提供同一更新重试 |
| light/dark 切换 | 保持 accent/high-contrast/density/font 偏好，重新计算对应主题 token |
| compact/default/relaxed | 只改变工作台行、相关行控件和正文卡片留白；三栏宽度与通用 UI 不变 |
| 字号设置行 | 左侧仅标签/说明；右侧完整 Slider 组稳定为 `224px`，在 `920px` 最小窗口内不越过行边界 |
| 默认桌面宽度 | 预览在右侧 sticky 同屏可见 |
| 窄于 `lg` | 预览回落单列，不产生横向滚动 |
| 连续调整强调色、对比度、字号或密度 | 成功 toast 复用 `desktop-preference-success`，不堆叠多个可互相遮挡的关闭按钮 |

## 5. Good / Base / Bad Cases

- Good：用户用键盘将 slider 调到 `14px`，或鼠标拖到 `24px`；成功后数字、预览、已打开正文和 version 1 storage 一致，重启恢复。
- Good：冷蓝 + 高对比在浅色和深色下保持冷蓝 primary/ring，只由高对比中性 token 增强文字、边界、输入和卡片层次。
- Base：没有存储值时根 DOM 使用默认四项，设置页回显默认值，storage 仍为空。
- Bad：组件直接写 localStorage/dataset、保存前乐观切换、读取坏值时静默回默认、预览复制一套颜色或密度映射。
- Bad：把密度变量挂到 Button、Dialog、设置页或三栏 grid，或只改变预览而不改变真实工作台。

## 6. Tests Required

- Action unit：缺失/合法/坏 JSON/未知字段/字号 `13`、`25`、小数；默认与保存值同步到真实 jsdom 根 DOM。
- Rollback unit：storage 写失败时断言旧 storage、属性值、属性缺失状态和 inline 字号全部恢复。
- Component：radio/switch/slider/radio 语义与方向键；成功后确认并复用稳定 toast ID、失败保留旧值、精确重试、坏值显式恢复默认；预览没有假按钮；字号组位于标准右列且 `w-56`，左列不包含 Slider。
- CSS contract：五组 light/dark selector 都定义三项强调 token且前景对比不低于 `4.5:1`；dark/high-contrast 顺序正确；密度变量消费者集合精确。
- Packaged E2E：从真实 `app.asar` 验证至少一个非默认强调色的 light/dark 计算 token、高对比两套中性 token、键盘 `14px`、鼠标 `24px`、三密度、真实来源/条目/正文卡片、三栏宽度与完整重启恢复；在 `920px` 宽度验证字号组保持 `224px`、左右列不重叠、预览回落单列，并保存截图。

## 7. Wrong vs Correct

### Wrong

```ts
setPreferences(next);
localStorage.setItem('agent-collab:appearance', JSON.stringify(next));
document.documentElement.dataset.density = next.density;
```

组件先乐观确认，且写失败会留下 React、storage 与 DOM 分裂状态。

### Correct

```ts
const confirmed = setAppearancePreferences({ ...preferences, density: nextDensity });
setPreferences(confirmed);
```

action 在单一边界内校验、应用、持久化并负责失败回滚；组件只接受已确认结果。
