# P2 阅读数据备份与恢复

## Goal

提供独立于 OPML 的版本化阅读数据 JSON 导出、无写入预检与事务恢复，使阅读状态和位置可迁移、可审计且幂等。

## Dependency

- version 1 document/parser/serializer 可在实现槽释放后并行启动；数据库恢复和 Electron 文件流程必须等待最终阅读状态、正文位置、scope 位置与 folder path 契约稳定。
- 不依赖基础搜索的派生表；复用最终阅读状态、正文位置、scope 位置、folder path 和现有 Electron 原生文件协调边界。

## Requirements

- R1：导出包含已读、收藏、稍后读、归档、正文进度和 timeline scope position；不包含媒体、AI、搜索派生表、FTS/向量数据。
- R2：文章稳定身份为规范化 Feed URL + `sourceKey`，不依赖本地 Feed/Entry UUID。
- R3：Feed scope 用规范化 Feed URL、folder scope 用 folder path、timeline anchor 用文章稳定身份，避免本地 UUID 泄漏到可移植格式。
- R4：选择文件后先预检，返回匹配、将改变、不变、无法匹配数量及可追踪明细；预检零写入。
- R5：确认恢复在单一 SQLite transaction 中执行。备份对成功匹配且明确包含的文章状态/正文位置权威覆盖，包括清除 nullable 状态；本地文章未出现在备份中保持不变。
- R6：备份中明确包含且成功匹配的 scope position 权威覆盖；本地 scope 未出现在备份中保持不变。无法匹配的 Feed/folder/anchor 显式报告。
- R7：重复恢复同一备份幂等；未知版本、重复身份、语义冲突、损坏 JSON 和文件错误显式拒绝。
- R8：导入/导出使用 Electron 原生 open/save dialog、内存 pending session 与同目录临时文件 rename；Renderer 不接收完整路径或原始 document。
- R9：OPML 继续只迁移订阅和文件夹，阅读备份不得隐式订阅缺失 Feed 或抓取网络。

## Acceptance Criteria

- [ ] production exporter 输出可被 strict parser 回读的 version 1 JSON，排序和序列化确定。
- [ ] 重新订阅产生新 UUID 后仍可按规范化 Feed URL + sourceKey 匹配状态。
- [ ] preview SQLite 前后完全一致，且匹配/改变/不变/未匹配明细准确。
- [ ] confirm 单事务权威覆盖匹配记录的 false/null，未包含的本地文章/scope 不变，任一写入失败整体回滚。
- [ ] 同一文件恢复第二次 changed=0，结果幂等；无网络请求。
- [ ] 文件取消不显示成功，读取/解析/save/rename/cleanup 失败均显式可见。
- [ ] 最窄测试、`bun run check` 与 `git diff --check` 通过。

## Out of Scope

- OPML 合并、自动订阅缺失 Feed、媒体/AI/搜索索引导出、云同步、加密备份。
