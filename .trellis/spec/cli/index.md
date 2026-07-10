# `@agent-collab/cli` 规范

## 入口结构

- `src/index.ts` 导出可复用的公共常量或 API。
- `src/cli.ts` 负责参数解析和直接执行判定。
- `bin/agent-collab.mjs` 只是已构建产物的薄启动器，不复制命令逻辑。

## 命令处理模式

`runCli(argv, io)` 是当前参考实现：参数和 IO 都可注入，函数返回退出码，不在可测试核心里直接调用 `process.exit()`。

- 正常帮助和版本写入 stdout，退出码为 0。
- 未知参数写入 stderr，退出码为 1。
- 新命令只有在真实能力接通后才能出现在帮助中；不要添加“即将支持”命令、固定成功文本或空处理器。
- 参数解析、输入验证和副作用分开；跨边界对象使用共享契约解析。

参考测试：`packages/cli/test/cli.test.ts`。发布形态还要执行 `bun run --filter @agent-collab/cli build`，再通过 `bin/agent-collab.mjs` 验证帮助、版本和错误出口。
