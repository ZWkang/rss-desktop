# 公网仓库隐私与历史卫生

## 1. Scope / Trigger

- 触发条件：新增或修改源码、文档、Trellis 任务、包元数据、提交身份、分支历史，或准备将仓库/分支设为公网。
- 目标：公网可达的 working tree、commit content、author/committer metadata 和提交消息不包含个人/企业邮箱、真实用户目录或工作区绝对路径。
- 根质量门 `bun run check:residue` 是唯一执行入口；不得新增平行的静默检查或只扫描当前文件的弱化脚本。

## 2. Signatures

```ts
findResidueInText(relativePath: string, content: string): ResidueFinding[];
scanRepository(rootDirectory: string): Promise<ResidueFinding[]>;
scanGitIdentity(rootDirectory: string): ResidueFinding[];
scanGitHistory(rootDirectory: string): ResidueFinding[];
```

```bash
bun run check:residue
```

- 项目批准身份：name `zwkang`，email `ZWkang@users.noreply.github.com`。
- 规则定义文件和聚焦测试可以保存禁用模式的假样例；其他文件没有例外。

## 3. Contracts

- 当前内容：扫描 tracked、untracked non-ignored 的全部非二进制文件和 symlink target，包括无扩展名配置、env 示例和 Trellis `.jsonl`；已删除 tracked 文件不读取。
- 邮箱：只允许 `users.noreply.github.com`、公开自动化协作者精确地址 `noreply@anthropic.com`，以及 RFC 保留的 `example.com` / `example.net` / `example.org` 测试域名；自动化域名下其他地址仍然禁止。
- Git identity：仓库本地 `user.name` / `user.email` 必须精确等于项目批准身份，不能依赖可能泄漏企业邮箱的全局配置。
- 历史元数据：所有本地 branches/tags 的 author/committer name 与 email 必须精确等于项目批准身份。
- 提交消息：与当前文件使用同一邮箱和用户目录规则；命中时只输出 commit、行号、规则名与 `<redacted>`。
- 路径：禁止 macOS、Linux、Windows 的真实用户目录绝对路径；使用 `<repo-root>`、`<ui-worktree-root>`、`<home>` 或运行时派生路径。
- 输出：邮箱与用户目录命中只能输出文件/commit、行号、规则名和 `<redacted>`，禁止把原值复制到 CI、Trellis 记录或聊天。
- `.mailmap` 只改变显示，不改变 commit object，不能作为隐私清理完成证据。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 当前文件出现非允许邮箱 | `non-public-email`，非零退出，值脱敏 |
| 当前文件出现真实用户目录 | `absolute-user-path`，非零退出，值脱敏 |
| 仓库本地 Git name/email 不符合批准身份 | `git-identity-name` / `git-identity-email` |
| 历史 author/committer name 或 email 不符合批准身份 | `git-author-name` / `git-author-email` / `git-committer-name` / `git-committer-email` |
| 历史提交消息包含非允许邮箱或真实用户目录 | 以 `commit:<hash>:message` 定位并脱敏失败 |
| 历史文件包含非允许邮箱或真实用户目录 | 以 `commit:path:line` 定位并脱敏失败 |
| Git 枚举、配置或历史解析失败 | 抛出带操作上下文的错误，禁止按“无命中”通过 |
| 仅存在 noreply、保留示例邮箱和占位路径 | 检查通过 |

## 5. Good / Base / Bad Cases

- Good：包 author 和每个 commit 使用项目批准 noreply；任务文档写 `<repo-root>/packages/server`。
- Base：测试需要邮箱时使用 `reader@example.com`；跨平台 shell 文档可以保留不代表真实 home 的挂载路径示例。
- Bad：把个人/企业邮箱写进 `package.json`、Trellis 任务或提交元数据；把本机 workspace 复制进 PRD；发现历史泄漏后只删除当前文件。

## 6. Tests Required

- Unit：非允许邮箱命中且 `value === '<redacted>'`；noreply 与保留示例邮箱通过。
- Unit：macOS/Linux/Windows 用户目录命中且脱敏；三个批准占位符通过。
- Integration：临时 Git 仓库的非批准 local identity 失败，改为批准身份后通过。
- Integration：临时 commit 的非批准 author/committer、隐私提交消息和用户目录内容分别产生稳定规则名。
- Integration：无扩展名配置与 Trellis `.jsonl` 中的隐私值不能绕过扫描。
- Repository gate：`bun run check:residue`、`bun run check`、`git diff --check`。
- 历史重写后：对 branches/tags 重新枚举 author/committer 和内容，禁用值计数必须为 0；不得只检查 `HEAD`。

## 7. Wrong vs Correct

### Wrong

```json
{
  "author": {
    "email": "<personal-or-corporate-email>"
  }
}
```

```md
在 <absolute-user-home>/Desktop/project 中执行。
```

### Correct

```json
{
  "author": {
    "email": "ZWkang@users.noreply.github.com"
  }
}
```

```md
在 <repo-root> 中执行。
```
