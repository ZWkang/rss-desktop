# `@agent-collab/cli`

Agent Collab 的命令行入口。当前只提供真实的帮助、版本和未知参数错误行为。

```bash
bun run --filter @agent-collab/cli build
./packages/cli/bin/agent-collab.mjs --help
./packages/cli/bin/agent-collab.mjs --version
```

尚未接入的协作命令不会出现在帮助中。
