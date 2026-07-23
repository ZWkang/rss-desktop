# 审计设计

## 审计边界

按四个相互独立的证据面执行：

1. 当前文件面：tracked、staged、unstaged、untracked non-ignored。
2. 历史对象面：`git rev-list --all` 可达 commits/trees/blobs。
3. 元数据面：commit author/committer、remote URL、refs 与路径名。
4. 防复发面：ignore 规则、env 示例、发布与构建配置。

本地 reflog、`.git/` 内认证缓存和用户全局 Git 配置不会随普通 push 发布，因此不作为公网内容扫描对象；仅在它们会影响“哪些 refs 会被推送”的判断时读取元数据，不输出秘密。

## 检测方法

- 优先运行本机已安装的专用秘密扫描器并保留其退出状态。
- 用 `rg`/Git plumbing 对敏感文件名、凭证模式、个人信息、本机路径、内部网络地址和数据制品做补充扫描。
- 对历史命中定位到 commit、path 和类型；从当前树再次检查以区分仍存在或仅历史存在。
- 对每个高/中风险候选人工读取最小必要上下文，排除文档示例、测试假值、哈希、锁文件完整性值等常见误报。

## 风险分级

- 阻断：可用或疑似可用凭证、私钥、认证数据库连接串、真实个人/业务数据；在当前或可达历史中都阻断直接公开。
- 高：内部服务地址、真实用户标识、敏感日志/导出，公开后产生明显隐私或攻击面。
- 中：个人作者邮箱、绝对本机路径、私有仓库地址、内部命名；通常需按公开策略处理。
- 低/信息：测试占位符、公开文档示例、不可逆指纹或无认证的本地开发默认值。

## 安全输出

任何疑似秘密只输出类型和短指纹，正文用 `<redacted>` 代替值。命令输出若含完整值，不直接转贴到最终报告。

## 清理设计

### 身份归一化

- 公开身份唯一值：name `zwkang`，email `ZWkang@users.noreply.github.com`。
- 历史重写同时覆盖 author 与 committer；根 `package.json` 和仓库本地 `user.name` / `user.email` 使用同一身份。
- 不使用 `.mailmap` 冒充清理，因为 `.mailmap` 只影响显示，不会从 commit object 删除原始邮箱。

### 路径清理

- 全部可发布分支中的真实主仓库路径改为 `<repo-root>`。
- UI worktree 路径改为 `<ui-worktree-root>`。
- 余下真实 home 前缀改为 `<home>`，重写后以原值和通用用户目录模式双重扫描。

### 隔离重写与回填

1. 在临时目录保存 branches/tags bundle、tracked binary patch、untracked tar 和 ref 快照。
2. 从当前本地仓库创建不共享 objects 的隔离标准 clone。
3. 在隔离 clone 中重写两个本地分支；验证 tree 内容、提交身份和敏感字符串。
4. 将新对象 fetch 到临时 refs，再原子更新本地 `main` / `refactor/ui-framework`。
5. 两个 worktree 都无 staged diff；更新 refs 后只刷新 index，不覆盖 working tree，并比较业务 diff/untracked 指纹。

### 防复发边界

- `scripts/check-residue.ts` 是唯一残留检查入口，同时检查当前候选文件、仓库本地 Git identity 和可发布历史。
- 隐私命中一律输出 `<redacted>`，不把原邮箱或路径写入 CI 日志。
- 聚焦测试使用保留的 `.invalid` 域名与虚构用户目录，不复制真实企业域名、邮箱或本机路径。
