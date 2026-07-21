# `@agent-collab/desktop`

RSS 阅读器的 Electron 桌面应用，包含隔离 preload、oRPC MessagePort IPC、随包本地服务生命周期、React renderer、主题和窗口控制。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，桌面端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/desktop start
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

## 当前能力

- 添加网站或直接 Feed URL：先执行 discovery，单候选直接订阅，多候选由用户明确选择，再走真实 Feed 创建与去重链路。
- 使用原生打开/保存对话框协调 OPML：选择文件后先展示无写入预检，用户确认后导入；导出使用同目录临时文件与 rename 原子保存。OPML 文件夹在来源区以只读层级展示，并可按直接归属筛选来源。
- 三栏阅读工作台：左侧提供全部条目、全部来源、需要处理、文件夹和来源；中栏分页显示全来源或单来源条目；右栏展开选中的真实文章。
- 阅读正文会先清洗 HTML，相对链接按文章 URL 解析，外链交给 Electron 主进程打开；远程图片改写为应用协议，再经认证本地服务代理和磁盘缓存加载。
- 来源管理显示手动刷新三态反馈、最近检查/成功时间、30 分钟周期计算的下次检查、最近 HTTP 状态、连续失败和最近错误；本地服务启动、失败与中断状态保持显式可见。

主进程自动管理应用资源中的 Bun runtime、服务入口、每次启动的访问凭据、SQLite 与媒体缓存路径；Renderer 不持有本地端口、凭据或文件系统路径。

当前只是 P2 阅读工作台的部分实现：阅读状态、未读、收藏、稍后读、归档、批量操作、阅读位置恢复、搜索、AI 能力和文件夹编辑尚未实现，也没有对应占位入口。
