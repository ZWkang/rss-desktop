---
name: trellis-public-repository-hygiene
description: "在公网发布、push、历史重写、敏感信息、提交身份、本机路径或 Git 历史相关请求中执行项目隐私与历史门禁。"
---

# Trellis 公网仓库卫生

本 skill 只负责把项目共享规则落实到检查、提交与发布动作，不复制禁用值或另建平行扫描规则。

## 执行顺序

1. 完整读取 `.trellis/spec/shared/public-repository-hygiene.md`。
2. 在文件变更、提交或发布前运行：

   ```bash
   bun run check:public-hygiene
   ```

3. 检查失败时保留非零退出与脱敏诊断，停止提交或发布；不得用删除当前文件、`.mailmap`、忽略规则或只改 Git 配置伪装成通过。
4. 每个新 commit 产生后立即重新运行 `bun run check:public-hygiene`，确认新的 author/committer metadata、message 与 content 都通过。

## 发布授权边界

- 普通 push 只在用户明确要求发布当前分支时执行。
- force push 与 mirror push 都需要用户对具体 remote、ref 和操作类型的明确授权；普通 push、公网发布或“清理一下”等模糊请求不构成授权。
- 未获对应明确授权时，不执行 force push、mirror push、历史重写或远端删除。
- 检查或历史修复失败时，不自动降级为追加提交，也不继续发布。

## 输出

- 只报告文件/commit 定位、行号、规则名和 `<redacted>`；不得回显命中的邮箱或真实用户目录。
- 明确区分当前树已通过与全部可发布 branches/tags 历史已通过，不能用前者代替后者。
