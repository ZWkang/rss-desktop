# P2 文件夹编辑与 OPML 完整往返

## Goal

把现有只读 OPML 文件夹升级为可编辑、可递归阅读且能完整保存空层级的本地文件夹系统。

## Dependency

- folder repository/service/routes、OPML 和文件夹 UI 可与 `07-22-p2-reading-collections-batch` 并行；递归 reading scope/count/scope-command 接线在收藏批量公共契约稳定后的集成检查点完成。
- 本任务将已有 reading scope/count/scope-command 扩展到递归 folder 范围，位置任务可并行完成核心持久化，但消费最终 folder scope 前必须重新读取本任务契约。

## Requirements

- R1：支持新建根/子文件夹、重命名、移动/重新挂载文件夹、将单个来源移动到文件夹或根级。
- R2：文件夹不得移动到自身或任一后代；同一父级不得出现同名文件夹；所有失败显式返回稳定错误。
- R3：只允许删除没有直接来源且没有直接子文件夹的空文件夹；非空删除拒绝并返回直接来源数和直接子文件夹数，不级联、不静默搬移。
- R4：文件夹点击进入递归文章阅读流，包含直接及所有后代来源；folder 未读计数和当前范围全部已读使用完全相同的递归范围。
- R5：文件夹名称负责选择阅读范围，独立箭头负责展开/收起；子文件夹仍可单独选择。“全部来源/需要处理”继续是来源管理入口。
- R6：空文件夹和完整层级持久化跨重启。OPML preview 显示所有 folder outline 但零写入；确认 import 后创建；export 确定性保留空层级。
- R7：文件夹编辑使用菜单和对话框，成功后从 server 重读 folders/feeds/counts；失败保留服务端已确认树和当前阅读，不做 optimistic 搬移。

## Acceptance Criteria

- [x] 新建、重命名、移动文件夹及移动来源均在真实 SQLite transaction 中持久化并跨重启。
- [x] 循环移动、同级重名、缺失目标显式失败且数据库前后不变。
- [x] 非空删除响应包含真实直接来源/子文件夹数量；清空后可显式删除。
- [x] 递归 folder 的条目分页、未读计数、全部已读共享同一后代集合。
- [x] OPML preview 零写入，确认 import 创建空文件夹，export → parse 保留完整确定性层级。
- [x] 文件夹名与展开箭头是两个可独立键盘操作的控件。
- [x] 最窄测试、`bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 拖拽排序、批量移动来源、级联删除、Feed 自定义排序。
