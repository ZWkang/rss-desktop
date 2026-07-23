# Implement · Reader home 首页 taste 精修

按 token → 字体 → 组件 → 微观 的顺序落地，每一步做完立即在浏览器里视觉签收，避免堆积后 debug 成本高。

## Pre-check

- [ ] `grep -rn "shared.css" demos/` 确认哪些 fixture 依赖 shared.css，评估联动影响。若多个 fixture 依赖：确认视觉联动是 OK 的（因为都是 warm-paper 家族内的位移），或者用 `data-theme` 属性隔离到 reader-home。
- [ ] 备份 preview 页：`demos/reader-home-palette-preview.html` 保留作对照，改造过程中随时对比 baseline (A).
- [ ] 确认 EB Garamond 在 Google Fonts 可用（有 500/600/italic 权重）。

## Step 1 · Palette Token 更新（对应 R1 · A1-A4）

- [ ] 打开 `demos/shared.css`，找到 `:root` 里的 palette section
- [ ] 按 design.md R1 表格逐项替换 hex（15 个既有 + 2 个新增）
- [ ] 新增 `--accent-cold: #1e3a5f` 与 `--accent-cold-soft: #3a5a80`
- [ ] 浏览器打开 `demos/reader-home.html` 视觉验证：整体色调应更"深、有 tension"，不再纯 warm cream
- [ ] 用 DevTools 检查 body text vs canvas 对比度 ≥ 4.5:1

**验收点**: AC1, AC2 (accent-cold 定义即可，使用在 Step 3), AC13 部分

## Step 2 · 字体系统重构（对应 R2 · B1-B3）

### 2.1 更新 `<link>` 与 CSS 变量

- [ ] 在 `demos/reader-home.html` head 里替换 fonts.googleapis 的 URL，加入 EB Garamond 500/600/italic-500
- [ ] 在 `demos/shared.css` 里：
  - `--font-display` 保持 Cormorant 首选
  - 新增 `--font-serif-text: 'EB Garamond', 'Iowan Old Style', Georgia, serif;`

### 2.2 替换 selector 字体

按 design.md R2 表格逐项替换：
- [ ] `.r-brand-word` → `--font-serif-text`
- [ ] `.r-entries-title` → `--font-serif-text`
- [ ] `.r-entry-title` → `--font-serif-text`
- [ ] `.r-article-headline` → 保留 `--font-display`，字重 500 → **600**
- [ ] `.r-article-body h2` → `--font-serif-text`
- [ ] `.r-article-body blockquote` → `--font-serif-text` italic（后续 C2 会重写此块，暂改字体）
- [ ] `.r-article-next-link` → `--font-serif-text`

### 2.3 视觉签收

- [ ] Sidebar wordmark 18px、pane title 26px、article headline 42px 三处逐一目视：不再发虚
- [ ] Cormorant 只出现在 article headline 一处

**验收点**: AC3, AC4

## Step 3 · 组件改造（对应 R3 · C1-C4）

### 3.1 C1 · Nav / Source active 竖线 + tint

- [ ] `.r-nav-item.active`：background 改 `color-mix(in oklab, var(--primary) 7%, var(--canvas))`，加 `position: relative` + `::before` 2px 竖线（如 design.md 所示）
- [ ] `.r-source-row.active`：因 tree guide `::before` 已占用，改用 `box-shadow: inset 2px 0 0 var(--primary)` + 同 tint 背景
- [ ] 视觉验证：Unread / The Verge 两个 active 态都是"左竖线 + 淡橙 tint"，不再大块 cream

### 3.2 C4 · Entry active

- [ ] `.r-entry.active`：同 3.1 处理（`::before` 竖线 + tint）
- [ ] 首条 entry active 态检查

### 3.3 C2 · Blockquote hanging quotation mark

- [ ] `.r-article-body blockquote` 去 `border-left`，改为 hanging `\201C`（design.md 代码块）
- [ ] 视觉验证：大 " 悬在 blockquote 左上，opacity 0.35 primary
- [ ] italic descender 检查（Section 4.1 rule）：blockquote 文本无 `y/g/j/p/q` 描边裁切

### 3.4 C3 · Unread dot → 短竖条

- [ ] `.r-entry-foot .r-unread-dot`：2px 宽 × 12px 高短竖条形（design.md 定义）
- [ ] `.r-entry.read` 已读态 → 透明（保持占位）
- [ ] Sidebar 里的 `.r-source-dot`（fetch status）**不动**

**验收点**: AC5, AC6, AC7

## Step 4 · 微观质感层（对应 R4 · D1-D3）

### 4.1 D1 · Hairline 分层

- [ ] R1 里 `--hairline` / `--hairline-soft` 已改；在浏览器里视觉签收：主 border 略冷，二级 divider 略暖，能看出微小层级。

### 4.2 D2 · Noise overlay

- [ ] `demos/reader-home.html` `<body>` 起始处（`.r-fixture-note` 之前）插入 `<div class="r-grain-overlay" aria-hidden="true"></div>`
- [ ] `shared.css` 里新增 `.r-grain-overlay` 规则（fixed / z-60 / pointer-events-none / opacity 0.035 / SVG data URI / mix-blend multiply）
- [ ] 视觉验证：
  - 纹理细腻不显条纹
  - 滚动时 overlay 固定不参与滚动
  - `pointer-events` 不阻挡点击
- [ ] 在 Retina 与 1x 屏两种 DPR 下目视（或 DevTools 缩放模拟）

### 4.3 D3 · Inset highlight

- [ ] `shared.css` 新增 `--shadow-inset-hairline: inset 0 1px 0 rgba(255,255,255,0.6);`
- [ ] `.r-shell` 已有 `--shadow-shell`，追加 `--shadow-inset-hairline`：`box-shadow: var(--shadow-shell), var(--shadow-inset-hairline);`
- [ ] `.r-entry-thumb`、`.r-article-cover` 视需要追加 inset highlight（可选，验收时判断）

**验收点**: AC8, AC9, AC10

## Step 5 · Accent-cold 语义落点（补 R1 · A4）

- [ ] `.r-account-scope`（`local · rss.db` 那行）颜色从 `--muted` 换为 `--accent-cold-soft`
- [ ] `.r-fixture-tag`（titlebar 右侧 "Design fixture" 大写标签）颜色从 `--muted` 换为 `--accent-cold`
- [ ] 视觉验证：整个页面能看到"三个层次的强调色"——primary rust（active / link / dot）、accent cold（fixture / scope 元信息）、neutral muted（普通标签）

**验收点**: AC2

## Step 6 · Full-scope Check（最后一次）

- [ ] 浏览器打开 `demos/reader-home.html`，与 `demos/reader-home-palette-preview.html` 的 A (current baseline) 并排对比，主观 taste 判断新版更精致 / 更少 AI-tell
- [ ] 逐条过 `prd.md` AC1-AC14
- [ ] 检查 `git diff` 只涉及：
  - `demos/shared.css`
  - `demos/reader-home.html`
  - `.trellis/tasks/07-23-reader-home-palette-tune/*`
  - `.trellis/workspace/zwkang/*`（journal）
- [ ] `grep -n "—\|–" demos/reader-home.html` 结果为空（AC14 em-dash 检查）
- [ ] `grep -rn "shared.css" demos/` 里其它 fixture 也快速目视，确认没被破坏

## Rollback

- 单文件回滚：`git checkout demos/shared.css demos/reader-home.html`
- 完整回滚：`git checkout demos/` + `python3 ./.trellis/scripts/task.py cancel 07-23-reader-home-palette-tune`

## 验证命令一览

```bash
# em-dash 检查
grep -n "—\|–" demos/reader-home.html

# shared.css 依赖检查
grep -rn "shared.css" demos/

# 视觉：浏览器打开
open demos/reader-home.html
open demos/reader-home-palette-preview.html   # 对照
```
