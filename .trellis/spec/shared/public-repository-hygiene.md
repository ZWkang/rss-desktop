# 公网仓库隐私与历史卫生

## 1. Scope / Trigger

- 触发条件：新增或修改源码、文档、Trellis 任务、包元数据、提交身份、分支历史，或准备将仓库/分支设为公网。
- 目标：公网可达的 working tree、commit content、author/committer metadata 和提交消息不包含个人/企业邮箱、真实用户目录或工作区绝对路径。
- 根质量门 `bun run check:public-hygiene` 是唯一执行入口；不得新增平行的静默检查或只扫描当前文件的弱化脚本。

## 2. Signatures

```ts
findPublicHygieneFindingsInText(relativePath: string, content: string): PublicHygieneFinding[];
scanRepository(rootDirectory: string): Promise<PublicHygieneFinding[]>;
scanGitIdentity(rootDirectory: string): PublicHygieneFinding[];
scanGitHistory(rootDirectory: string): Promise<PublicHygieneFinding[]>;
```

```bash
bun run check:public-hygiene
bun scripts/check-public-hygiene.ts --commit-message-file <message-file>
bun scripts/ensure-trellis-public-hygiene-context.ts
```

- 项目批准身份：name `zwkang`，email `ZWkang@users.noreply.github.com`。
- 聚焦测试中的禁用模式假样例必须在运行时拼接，不能通过整文件跳过形成扫描盲区。
- `ensure-trellis-public-hygiene-context.ts` 通过 `TASK_JSON_PATH` 接收新任务的 `task.json` 路径，只允许修改当前仓库 `.trellis/tasks/` 下任务的 `implement.jsonl` 与 `check.jsonl`。

## 3. Contracts

- 当前内容：扫描 tracked、untracked non-ignored 的全部非二进制文件和 symlink target，包括无扩展名配置、env 示例和 Trellis `.jsonl`；已删除 tracked 文件不读取。
- 邮箱：只允许 `users.noreply.github.com`、公开自动化协作者精确地址 `noreply@anthropic.com`，以及 RFC 保留的 `example.com` / `example.net` / `example.org` 测试域名；自动化域名下其他地址仍然禁止。
- Git identity：仓库本地 `user.name` / `user.email` 必须精确等于项目批准身份，不能依赖可能泄漏企业邮箱的全局配置。
- 历史元数据：所有本地 branches/tags 的 author/committer name 与 email 必须精确等于项目批准身份。
- 提交消息：与当前文件使用同一邮箱和用户目录规则；命中时只输出 commit、行号、规则名与 `<redacted>`。
- 历史内容：`git grep` 输出必须被流式消费和逐行解析，不能受 child process 默认 stdout 缓冲上限影响；输出超过该阈值时仍要完成全部 branches/tags 扫描。
- 历史夹具：仅已从当前树删除的早期门禁定义文件和聚焦测试路径可以跳过历史内容扫描；当前文件没有整文件例外，测试假值必须在运行时拼接。
- 路径：禁止 macOS、Linux、Windows 的真实用户目录绝对路径；使用 `<repo-root>`、`<ui-worktree-root>`、`<home>` 或运行时派生路径。
- 输出：邮箱与用户目录命中只能输出文件/commit、行号、规则名和 `<redacted>`，禁止把原值复制到 CI、Trellis 记录或聊天。
- `.mailmap` 只改变显示，不改变 commit object，不能作为隐私清理完成证据。
- Trellis task：`.trellis/config.yaml` 的 `after_create` hook 向 `implement.jsonl` 与 `check.jsonl` 各注入一次本规范；hook 失败只会警告，因此工作流在 `task.py start` 前必须再次确认两个 manifest。
- Trellis check：各平台 `trellis-check` agent 必须把 `bun run check:public-hygiene` 作为阻断门禁，不能把命中或命令错误降级为建议。
- Git hooks：`pre-commit` 先执行完整仓库门禁再执行 staged lint；`commit-msg` 用同一规则检查消息文件，再执行 commitlint。工作流还必须在每个新 commit 后重新扫描，使新产生的 metadata、message 与 content 进入检查面。
- 发布授权：检查、提交与发布分离。Trellis 或 AI 不自动 push；普通 push 需要明确发布请求，force push 与 mirror push 需要对具体 remote、ref 和操作类型的明确授权。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 当前文件出现非允许邮箱 | `non-public-email`，非零退出，值脱敏 |
| 当前文件出现真实用户目录 | `absolute-user-path`，非零退出，值脱敏 |
| 仓库本地 Git name/email 不符合批准身份 | `git-identity-name` / `git-identity-email` |
| 历史 author/committer name 或 email 不符合批准身份 | `git-author-name` / `git-author-email` / `git-committer-name` / `git-committer-email` |
| 历史提交消息包含非允许邮箱或真实用户目录 | 以 `commit:<hash>:message` 定位并脱敏失败 |
| 历史文件包含非允许邮箱或真实用户目录 | 以 `commit:path:line` 定位并脱敏失败 |
| 当前测试或门禁源码直接写入禁用假值 | 按普通当前文件阻断；不得新增整文件白名单 |
| 历史命中来自两个已删除的早期门禁夹具路径 | 仅这两个精确路径忽略；其他历史路径继续阻断 |
| 历史 grep 输出超过 child process 默认缓冲 | 流式完成扫描并按实际命中结果返回，不得以 `ENOBUFS` 中断 |
| Git 枚举、配置或历史解析失败 | 抛出带操作上下文的错误，禁止按“无命中”通过 |
| commit message 参数缺失、文件不可读或命中规则 | `commit-msg` 非零退出；原始路径和命中值不回显 |
| `TASK_JSON_PATH` 越界、manifest 缺失或 JSONL 非法 | hook 非零退出且不部分写入另一个 manifest |
| manifest 已有相同规范条目 | 保持一条；重复条目收敛为一条；其他条目顺序不变 |
| `after_create` hook 警告或未注入 | Phase 1.3 显式检查并在 start 前补齐，不能继续假定上下文已加载 |
| `trellis-check` 的公网卫生门禁失败 | 检查任务失败，禁止报告完成或进入提交/发布 |
| 仅存在 noreply、保留示例邮箱和占位路径 | 检查通过 |

## 5. Good / Base / Bad Cases

- Good：包 author 和每个 commit 使用项目批准 noreply；任务文档写 `<repo-root>/packages/server`。
- Good：新建 Trellis task 后两个 context manifest 都只含一条本规范；提交前、commit-msg、提交后和独立检查共用同一个公网卫生实现。
- Good：当前测试用字符串片段在运行时组装禁用假值；历史兼容只识别两个已删除夹具的精确路径。
- Base：测试需要邮箱时使用 `reader@example.com`；跨平台 shell 文档可以保留不代表真实 home 的挂载路径示例。
- Bad：把个人/企业邮箱写进 `package.json`、Trellis 任务或提交元数据；把本机 workspace 复制进 PRD；发现历史泄漏后只删除当前文件。
- Bad：因为聚焦测试需要禁用假值，就跳过整个当前测试文件或扩大历史路径例外。
- Bad：只在 prompt 中提醒 AI、只检查 staged diff、依赖 `.mailmap`，或 hook 警告后继续 start/push。

## 6. Tests Required

- Unit：非允许邮箱命中且 `value === '<redacted>'`；noreply 与保留示例邮箱通过。
- Unit：macOS/Linux/Windows 用户目录命中且脱敏；三个批准占位符通过。
- Integration：临时 Git 仓库的非批准 local identity 失败，改为批准身份后通过。
- Integration：临时 commit 的非批准 author/committer、隐私提交消息和用户目录内容分别产生稳定规则名。
- Integration：临时 commit 产生超过 child process 默认缓冲的历史 grep 输出时仍完整扫描，允许值不形成误报。
- Integration：已删除的两个早期门禁夹具路径不形成历史误报，其他路径中的相同禁用值仍然阻断。
- Integration：无扩展名配置与 Trellis `.jsonl` 中的隐私值不能绕过扫描。
- Integration：commit message CLI 覆盖允许消息、隐私命中、参数缺失和文件不可读；失败输出不得包含原始敏感值或消息文件路径。
- Integration：task context 注入覆盖 exact-once、重复调用幂等、保留其他条目顺序、越界拒绝和非法 JSONL 不部分写入。
- Repository wiring：断言 `after_create`、pre-commit、commit-msg、工作流、项目 local skill 与全部 `trellis-check` 入口都引用同一门禁。
- Repository gate：`bun run check:public-hygiene`、`bun run check`、`git diff --check`。
- 历史重写后：对 branches/tags 重新枚举 author/committer 和内容，禁用值计数必须为 0；不得只检查 `HEAD`。

## 7. Wrong vs Correct

### Wrong

```yaml
# 只依赖提示词，创建新任务时不加载规范。
hooks: {}
```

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

```yaml
hooks:
  after_create:
    - "bun scripts/ensure-trellis-public-hygiene-context.ts"
```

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
