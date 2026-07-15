# P2 阅读工作台主页设计与契约

## Goal

在 `demos/` 里交付一份可视化的桌面 RSS 阅读器主页设计 fixture (`reader-home.html`)，探索
`BLUEPRINT.md §5.2 / ARCHITECTURE.md §5.5` 描述的 **P2 阅读工作台** 主界面：三栏
(订阅源 · 文章列表 · **正文阅读**)。视觉延续 `/design.md` 的暖色编辑式
RSS 阅读器体系，字体、颜色和圆角全部从 `demos/shared.css` 的 tokens 派生。

## Scope

- **只交付设计 fixture**：静态 HTML + CSS，走 `demos/` 目录评审。
- **不动 contracts / server / desktop 源码**：本任务不引入运行时代码变更。
- **实际实施在别处任务处理**：本任务不承担 contracts 契约冻结、正文清洗管线、
  阅读状态持久化、搜索或桌面接线等任何真实工程动作。

## Confirmed facts

- P2 完成门槛 (`BLUEPRINT.md` L123)：三栏 · 文件夹 · 未读/收藏/稍后读 · 批量 ·
  正文视图 · 基础搜索；重启后订阅/文章/阅读状态一致；正文失败可回原文。
- P2 硬依赖 P1 稳定文章模型 (`ARCHITECTURE.md` L196)；P1-A 尚未合并，本任务
  只做设计，不冻结契约。
- 阅读界面约束 (`ARCHITECTURE.md §5.5`)：外部 HTML 清洗后再渲染，时间/未读顺序
  不被隐式重排，阅读状态不被抓取修改，键盘可达。

## Requirements

- 主页三栏布局，右栏承载正文阅读 (与 P1-A 的"来源健康诊断"语义区分)。
- 视觉 token 全部来自 `demos/shared.css`，不 inline hex，不引入新字体族。
- 正文栏使用 Cormorant Garamond serif display + Inter body，行宽约 640px，
  行高 1.7，符合 editorial 舒适阅读节奏。
- 内容为**明确标注**的设计示例数据，不得被误读为运行时数据。

## Out of scope

- 未读/收藏/稍后读状态的契约字段落地。
- 正文 HTML 清洗管线设计。
- 搜索、批量操作、快捷键地图的详细规约。
- 明暗主题、窄窗口响应细节 (后续切片再做)。

## Acceptance criteria

- [x] `demos/reader-home.html` 存在且可以在浏览器直接打开。
- [x] 页面清晰呈现三栏；左栏订阅源 (含未读徽标) · 中栏文章列表 (含未读圆点/来源/时间/摘要) · 右栏正文阅读 (headline · byline · body · image · footer)。
- [x] 视觉 token 全部来自 `shared.css` 定义的 CSS 变量。
- [x] 页头/页脚显式说明"设计 fixture · 不进入产品运行时"。

验证记录：2026-07-15 使用本机 `agent-browser` 在 1440×960 视口打开本地 HTTP fixture；可访问性快照识别 22 个交互元素，控制台与页面错误为空。
