# P2 本地基础搜索

## Goal

对本地已保存文章提供确定性普通包含搜索，覆盖约定字段、跨越归档状态并稳定分页，不引入 P3 网页全文、分词或向量检索。

## Dependency

- 搜索 projection/query/repository/routes 可在实现槽释放后独立启动，不依赖位置任务归档。
- 搜索结果复用 collections 最终 ReadingEntry/归档状态；该接线等待 collections 集成检查点。搜索不持久化结果时间线位置。

## Requirements

- R1：搜索字段为标题、作者、Feed 标题、摘要、`contentText` 和从 `contentHtml` 安全提取的纯文本。
- R2：仅搜索本地 SQLite 已保存内容，不发起网络请求，不读取网页正文。
- R3：查询采用确定性 NFKC + 小写规范化后的单字段普通包含匹配；不提供模糊、分词、相关度、高级语法、保存搜索或规则。
- R4：结果包含收件箱和归档文章，按 `Entry.createdAtMs DESC, id DESC` 稳定游标分页并显示真实阅读状态。
- R5：空白查询不执行；用户明确提交搜索后进入结果范围，清空后回到收件箱且不自动选中正文。
- R6：已有 Entry 在升级时生成可验证搜索文档；新 Entry 与搜索文档同事务写入。刷新或 Feed 标题变化后派生文档保持同步，阅读状态不受影响。
- R7：搜索索引/派生生成失败阻止对应写入或启动完成并显式暴露，不静默漏搜。
- R8：P2 不创建 FTS、tokenizer、向量列/扩展、embedding 接口或 P3 占位。

## Acceptance Criteria

- [ ] 每个约定字段都能独立命中；HTML script/style/template 等非正文节点不会成为搜索文本。
- [ ] 中文、英文大小写、Unicode 兼容字符和空白规范化结果确定。
- [ ] 已归档文章可被搜索并显示归档状态；分页排序稳定且无相关度重排。
- [ ] preview/查询过程无任何网络请求；刷新/重启后搜索文档与 Entry/Feed 标题一致。
- [ ] 空查询、坏游标、搜索文档缺失/损坏和生成失败显式处理。
- [ ] 代码和 UI 中不存在 P3 向量/分词占位。
- [ ] 最窄测试、`bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 网页全文提取、FTS、中文分词、向量化、混合检索、搜索建议/历史、高级筛选。
