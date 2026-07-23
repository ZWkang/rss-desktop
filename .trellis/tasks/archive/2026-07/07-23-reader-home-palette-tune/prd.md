# Reader home 首页 taste 精修

## Goal

在保留当前 warm-paper + rust 家族的前提下，将 `demos/reader-home.html` 首页从"标准 AI 生成的 warm editorial reader"提升到"有辨识度、去 AI-tell、经得起 taste review"的视觉水准。改动集中在 `demos/shared.css`（全局 token）与 `demos/reader-home.html`（局部组件），不影响产品运行时代码（`packages/desktop`）。

## Context

- 本轮基于 `design-taste-frontend` skill 对现首页做的 review，识别出三类主要 AI-tell：
  1. **色板家族**精确命中 Section 4.2 "premium-consumer palette ban"（`#faf9f5` / `#efe9de` / `#cc785c` / `#141413` 全在 banned list）。
  2. **Cormorant Garamond** 用在 18-26px 中小尺寸时 hinting 崩，发虚发飘。
  3. **组件 active 态**大块 cream-strong 填充，缺少精致度。
- 用户明确要保留 warm-paper + rust 家族，不换配色方向；改进方式是**在家族内做微调 + 加冷色 secondary + 字体范围收缩 + 组件精修 + 微观质感层**。
- 目标产物是设计 fixture 而非产品运行时；`packages/desktop` 不动。

## Requirements

### R1 · Palette 层（A1-A4，全部四项）

- **A1** `--canvas` 从 `#faf9f5` 调整到不精确命中 banned list 的邻近值（目标：微降暖度或微加冷灰）。
- **A2** `--primary` 从 `#cc785c` (soft clay) 推向更深、更饱和的 rust；同时 `--primary-active` 联动。
- **A3** `--ink` 从 `#141413` 推向 `#0f0f0d` 或更深，headline weight 感更实。
- **A4** 新增 `--accent-cold`（ink blue 或 muted teal 二选一），用于次要状态（如某类 status pill / 二级 link hover），打破全暖 monochrome。

### R2 · 字体层（B1-B3，全部三项）

- **B1** Cormorant Garamond 使用范围收缩到 **article headline 42px+** only；`--brand-word` / `--entries-title` / `--article-figure-caption` / `blockquote` 全部换成 sans 或换成一款中层 serif。
- **B2** `.r-article-headline` 字重从 `500` 升到 `600`。
- **B3** 引入一款在 20-30px 也扛得住的 display serif（GT Sectra Text / Tiempos Text / Reckless Neue 三选一）承接中层排版，Cormorant 只做 40px+。若无法拿到商业授权字体，可退回用 `Fraunces` / `Playfair Display` 之外的开源 serif（如 `Cormorant Infant`、`EB Garamond`、`Cardo`），并在 design.md 说明选型理由。

### R3 · 组件层（C1-C4，全部四项）

- **C1** `.r-nav-item.active` / `.r-source-row.active`：从"大块 `--surface-cream-strong` 填充"改成"左 2px `--primary` 竖线 + primary @ 6-8% mix tint"。
- **C2** `.r-article-body blockquote`：去掉 `--primary` 左边框，改为 hanging quotation mark（大 " 装饰）+ 更大缩进，更编辑派。
- **C3** `.r-unread-dot`：从 6px 缩到 4px；或换成左侧 2px 短竖条形（`▍`）保留同语义但换视觉语汇。二选一。
- **C4** `.r-entry.active`：与 C1 联动——去大块 cream-strong 填充，加左 2px primary 竖线 + 淡 tint。

### R4 · 微观质感层（D1-D3，全部三项）

- **D1** `--hairline` 与 `--hairline-soft` 冷暖分层：`--hairline` 微冷 (`#e0dcd2` 邻近)，`--hairline-soft` 保持现值，形成两级 hairline 语汇。
- **D2** 加 fixed SVG noise overlay：`fixed inset-0 z-[60] pointer-events-none` 层，透明度 3% 左右，提升纸张质感。必须 `pointer-events: none` 且不在滚动容器内（Section 6.E 规范）。
- **D3** 新增 `--shadow-inset-hairline`：`.r-shell` / `.r-entry-thumb` / `.r-article-cover` 顶边加 1px inner top highlight，模拟纸张厚度。

## Non-Goals

- 不换色板家族（不动到 olive / cobalt / forest / mono 方向）。
- 不动 `packages/desktop` 生产代码，仅 `demos/*.html` + `demos/shared.css`。
- 不改 fixture 里的 sidebar 结构、entry list 数据、article 正文结构。
- 不动交互态（drag-drop / context menu / delete confirm 三张 state card 内容不动）。
- 不加 motion（当前 dial `MOTION 2` 不变）。

## Acceptance Criteria

- [ ] **AC1** `shared.css` 内色板 token 已按 R1 更新，且新 hex 值不再精确落在 taste skill Section 4.2 banned list（`#faf7f1`/`#f5f1ea`/`#efeae0`/`#ece6db`/`#e8dfcb` 及 `#b08947`/`#b6553a`/`#9a2436`/`#9c6e2a`/`#bc7c3a` 等）。
- [ ] **AC2** `--accent-cold` 已新增并至少在一处产品语义组件中使用（不是纯装饰）。
- [ ] **AC3** Cormorant Garamond 除 `.r-article-headline` 外全部退出；替换字体在浏览器渲染下 20-30px 尺寸不再发虚（视觉验证）。
- [ ] **AC4** `.r-article-headline` `font-weight: 600` 生效，且已在 `<link>` 里请求了 600 权重字重。
- [ ] **AC5** `.r-nav-item.active` / `.r-source-row.active` / `.r-entry.active` 均有 2px primary 左竖线 + 淡 tint，不再大块 `cream-strong` 填充。
- [ ] **AC6** `.r-article-body blockquote` 无 primary 左 border，改为 hanging quotation mark + 缩进方案。
- [ ] **AC7** `.r-unread-dot` 视觉尺寸 ≤ 4px 或换为左短竖条。
- [ ] **AC8** `--hairline` 与 `--hairline-soft` 两值有明显冷暖差；页面渲染下能看出层级。
- [ ] **AC9** fixed noise overlay 存在且 `pointer-events: none`；`shell` 滚动时 overlay 不参与滚动。
- [ ] **AC10** `.r-shell` 顶边有 1px inner highlight（`--shadow-inset-hairline`），模拟纸厚。
- [ ] **AC11** 页面在浏览器打开后，与 preview 页对照，主观 taste 判断"不再像 AI 默认 warm-paper reader"（视觉验证 + 描述验证）。
- [ ] **AC12** 无 `packages/desktop` 代码改动；`git diff` 只涉及 `demos/*` 与 `.trellis/*`。
- [ ] **AC13** 页面所有 `AA` 对比度不劣于原基线（body text vs canvas / primary vs canvas 均 ≥ 4.5:1，headline ≥ 3:1）。
- [ ] **AC14** 无 em-dash（`—` / `–`）出现在任何可见文本（延续 skill Section 9.G）。

## Notes

- 具体 hex 值在 `design.md` 里定；PRD 只锁需求方向。
- 字体选型需要 `design.md` 落地方案（哪款、字重、fallback stack、是否走 Google Fonts）。
- 组件改造顺序在 `implement.md` 里排（先 token 后组件，先 palette 后字体）。
