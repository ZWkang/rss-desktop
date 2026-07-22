# 本地基础搜索 TDD 实施计划

## 1. Preflight

- [ ] 用户已授权并行接续；确认 collections 的 ReadingEntry 集成点与搜索流所有权。
- [ ] 确认 `parse5@8.0.1` 仍是 server 直接依赖，运行 reading/feed 基线。

## 2. Slice A：文本提取与 query contract

### Red
- [ ] 覆盖六字段、中文/英文/兼容字符/空白、实体、嵌套 HTML、script/style/template 跳过。
- [ ] 覆盖空 query、limit、坏 cursor 和 response state。
### Green / Refactor
- [ ] 实现唯一 normalization/extractor 与共享 query/response schemas。

## 3. Slice B：projection migration/backfill

### Red
- [ ] 旧文件库升级、缺失文档回填、重复启动、解析/写入失败阻止 ready。
- [ ] 新 Entry 同事务投影、Entry 失败回滚、Feed 标题变化同步、refresh duplicate 保留。
### Green / Refactor
- [ ] 新增 projection table、materializer，并接入 FeedRepository transaction。

## 4. Slice C：稳定查询链

### Red
- [ ] 真实 SQLite 覆盖每列命中、不跨字段假命中、归档包含、稳定分页、缺失 projection 完整性错误。
- [ ] route/IPC/action 覆盖编码、schema、request id 和零网络。
### Green / Refactor
- [ ] 实现 SearchRepository/Service/HTTP/IPC/action，不引入 FTS 或 vector。

## 5. Slice D：搜索 UI

### Red
- [ ] 覆盖 label/Enter/button、空白不执行、loading/empty/error/load-more、清空回收件箱、无自动选中。
- [ ] 点击归档结果打开正文并保持归档可见，mark-read 失败不阻断。
### Green / Refactor
- [ ] 在左栏挂真实搜索入口并复用 ReadingEntry/Article 行为。

## 6. Verification

- [ ] contracts/server/desktop 各自 typecheck + test:run。
- [ ] 使用受控本地 fixture 断言搜索零网络。
- [ ] `rg -n "fts|vector|embedding|tokenizer"` 检查本任务改动无 P3 占位。
- [ ] `bun run check`
- [ ] `git diff --check`
- [ ] `trellis-check` 与基础搜索 spec 更新完成。
