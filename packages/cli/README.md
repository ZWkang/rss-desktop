# `@agent-collab/cli`

RSS 阅读器工程的命令行入口。当前只提供真实的帮助、版本和未知参数错误行为。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，CLI 只在出现真实导入、导出或诊断需求后扩展，条件见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/cli build
./packages/cli/bin/agent-collab.mjs --help
./packages/cli/bin/agent-collab.mjs --version
```

Feed 导入、导出和诊断等命令只有在对应真实行为接通后才会加入帮助。
