# 暂时隐藏设置页信息管理

## Goal

保留首页全局文章搜索与 Command 结果直开能力，暂时停止在设置页公开保存搜索、标签管理和内容规则。

## Requirements

- 首页侧栏“搜索全部文章”、快捷键、Command 查询与结果选择行为完全保留。
- 设置页“阅读”分区继续存在，但恢复为设置骨架统一的“正在设计中”内容。
- `SavedSearchManager`、`TagManager`、`RuleManager`、规则预览与评估历史不在设置路由挂载。
- 进入设置页或切换到“阅读”时，不发起保存搜索、标签或规则列表请求。
- 不删除对应组件、actions、contracts、server、SQLite 数据或索引能力，之后可重新挂载。

## Acceptance Criteria

- [x] 首页仍可点击或用 `Meta/Ctrl+K` 打开全局搜索。
- [x] 设置页“阅读”中不存在“信息管理”“保存搜索”“标签管理”“内容规则”及相关操作按钮。
- [x] “阅读”分区显示设置骨架的明确未开放状态，不出现空白页。
- [x] 设置页测试证明三类管理 action 未被调用。
- [x] Desktop focused/full tests、typecheck、package、真实 `app.asar` E2E、`check:residue` 与 `git diff --check` 通过。

## Test Boundaries

- Public interface：设置侧栏“阅读”按钮、阅读内容区域、首页“搜索全部文章”按钮与 Command dialog。
- Mock boundary：只监测既有 saved-search、tag、rule actions 是否被调用；不 mock SettingsShell 私有 state。
- 当前工作区开始时为 clean；本任务只修改设置挂载、对应测试与任务文件。
