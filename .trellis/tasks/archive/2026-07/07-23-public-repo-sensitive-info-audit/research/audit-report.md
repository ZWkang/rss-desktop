# 公网提交敏感信息审计报告

审计日期：2026-07-23

## 结论

未发现私钥、云厂商/API token、JWT、真实认证连接串、可提交数据库、日志或业务导出。

本地 `main` 与 `refactor/ui-framework` 已完成历史重写：提交作者/提交者统一为项目批准的 GitHub noreply 身份，包作者邮箱已同步清理，真实 macOS 用户目录已替换为仓库无关占位符。当前文件、两个本地分支和 tags 的自动复扫通过。

远端没有在本轮被强制改写。当前本地历史与远端历史已经分叉；只有完成经确认的 force-with-lease 后，远端旧历史才会被替换。不得使用普通 push 或 mirror push 代替这一步。

## 覆盖范围

- 当前分支：`main`；清理后与 `origin/main` 分叉。
- 初始候选：767 个 tracked 文件、25 个 untracked non-ignored 文件；索引无 staged diff。
- 收尾时工作树受并行任务影响增长到 795 个 tracked/untracked non-ignored 文件；已对最新集合重新扫描。
- 清理时历史：2 个本地分支、78 个可达 commits。
- 本地 refs：额外检查 9 个 `refs/codex/turn-diffs/*` tree refs；它们不会被普通 `git push --all` 推送。
- 元数据：remote、commit author/committer、commit message、文件路径、symlink、图片元数据候选。

本机没有安装 `gitleaks`、`trufflehog`、`detect-secrets` 或 `git-secrets`。审计明确保留此限制，并使用可复核的 Git/文本模式扫描覆盖常见 provider token、私钥、JWT、认证 URL、generic secret assignment、邮箱、绝对用户路径、私网地址和敏感文件名。

## 已清理阻断项

### Git 提交作者/提交者邮箱

- 清理前，本地历史同时包含个人邮箱和企业邮箱，且存在于 author 与 committer metadata。
- 已在隔离副本中重写两个本地分支，author/committer 的 name 与 email 现在只有批准的公开身份。
- 仓库本地 Git 配置已设置为同一公开身份；未修改用户全局 Git 配置。

### 包作者元数据

- 当前 `package.json` 及两个分支历史版本中的 author 已统一为公开用户名和 GitHub noreply 地址。

### 真实本机路径

- 清理前，`refactor/ui-framework` 的 4 个提交快照包含真实 macOS 用户目录绝对路径，涉及：
  - `.trellis/tasks/07-21-ui-framework-review/{prd,implement}.md`
  - `.trellis/tasks/archive/2026-07/07-21-ui-framework-review/{prd,implement}.md`
- 已将主仓库、UI worktree 和 home 路径分别替换为 `<repo-root>`、`<ui-worktree-root>` 与 `<home>`。
- 通用 macOS/Linux/Windows 用户目录规则与原路径定向扫描均为零命中。

## 非阻断观察

- Remote 为 `https://github.com/ZWkang/rss-desktop.git`，URL 不含 userinfo/token。
- `.gitignore` 已忽略 `data/` 和 `.env`。本地 `data/agent-collab-dev.sqlite` 为 40 KiB SQLite，确认被 `data/` 规则忽略，Git 当前与历史均未收录数据库。
- `.gitignore` 只覆盖精确 `.env`，没有覆盖 `.env.*`、私钥/证书文件、`.npmrc` 等常见凭证载体。这是后续治理项，不是当前泄漏。
- `.trellis/workspace/zwkang/` 和 95 个 tracked Trellis task 文件会公开开发日期、分支、提交和产品决策。未发现真实 session id、邮箱、客户/公司内部标识或凭证，但是否公开这些过程记录属于仓库治理选择。
- 三个认证 URL 命中全部位于测试文件且 host 为 `example.com`；token/password 候选均为运行时随机值、环境变量/schema 引用或测试假值。
- 图片历史只包含当前 10 个 PNG/JPEG 对象，字符串元数据检查未发现 GPS、作者、邮箱或本机路径。
- Commit message、历史删除文件、symlink target、credential config filename 和 signed URL 查询参数未发现额外敏感内容。

## 清理与恢复证据

- 重写前已创建 branches/tags bundle、refs 快照、主工作区 tracked patch、untracked archive 与逐文件校验清单。
- 备份目录：`/tmp/agent-collab-public-cleanup.Tx6zcG`。该目录包含清理前敏感历史，只用于本地恢复，不得复制进仓库或上传公网。
- 隔离副本先完成身份、内容和新旧顶端树差异检查，再使用旧 ref 值保护原子更新两个本地分支。
- `main` 的业务 tracked patch 哈希、15 个 untracked 文件内容校验和均与重写前一致。
- `refactor/ui-framework` worktree 重写前后保持 clean；两个工作区均没有产生 staged diff。

## 最终验证

- `bun test ./tests/residue.test.ts`：11 项通过；覆盖非允许邮箱、三平台用户目录、无扩展名配置、Trellis `.jsonl`、symlink、local Git identity、commit metadata/message/content。
- `bun run check:residue`：通过；当前候选文件、local Git identity、branches/tags 的提交身份、消息和内容均无阻断命中。
- 禁用企业标识、原个人邮箱域名和真实本机用户目录的当前树定向扫描：0 命中。
- `bun run check`：lint、全部包 typecheck、全部测试通过；最终仅在全仓 Prettier 阶段因其他并行任务的 `demos/reader-home.html`、`demos/reader-home-palette-preview.html` 和既有 `demos/reader-toolbar-redesign.html` 失败。本任务拥有的格式化候选单独检查通过，未改动这些 demo。
- `git diff --check`：通过。
- 远端只读复核确认仍停留在重写前的 `main`，且没有 `refactor/ui-framework`；本轮未修改远端。

## 发布判定

- 本地 `main` 与 `refactor/ui-framework`：通过当前凭证与隐私检查，可作为后续公网发布源。
- 现有远端：未清理，仍保留重写前历史；本轮没有执行 force push。
- Mirror push：禁止。本地工具 refs 和恢复对象不属于产品仓库发布面。
