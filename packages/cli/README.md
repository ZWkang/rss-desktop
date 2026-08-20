# `@agent-collab/cli`

Agent Collab 的 Agent 命令核心与用户命令行入口。CLI 通过本机 MCP endpoint 调用已经接通的 Reading 与 Feed 能力，不读取业务 sidecar 的端口或 token；MCP sidecar 则在进程内复用本包的 `command-core`。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，CLI 只在出现真实导入、导出或诊断需求后扩展，条件见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/cli build
./packages/cli/bin/agent-collab.mjs --help
./packages/cli/bin/agent-collab.mjs --version
./packages/cli/bin/agent-collab.mjs reading list-unread --json
./packages/cli/bin/agent-collab.mjs --json reading mark-read <entry-id>
./packages/cli/bin/agent-collab.mjs reading mark-unread <entry-id>
./packages/cli/bin/agent-collab.mjs feed add <url>
./packages/cli/bin/agent-collab.mjs feed delete <feed-id>
./packages/cli/bin/agent-collab.mjs feed delete <feed-id> --confirm <feed-id> --expected-entry-count <count>
```

MCP endpoint 按 `--endpoint`、`AGENT_COLLAB_MCP_URL`、`http://127.0.0.1:49051/mcp` 的顺序解析。`--endpoint` 必须位于资源命令前；`--json` 可以位于资源命令前或作为命令的最后一个参数，且只能出现一次。列表命令还支持 `--limit`、`--cursor` 与显式 `--include-content`。

`feed delete <feed-id>` 只返回删除预览，不写数据库。永久删除必须同时传入预览中的同一 Feed ID 与文章数；确认成功后会删除该 Feed 及它拥有的文章、阅读状态、正文、修订和派生数据。

安全提示：MCP 仅限本机但未认证，本机其他进程可调用。localhost 与固定端口都不构成客户端身份认证。

退出码为：`0` 成功，`1` 非预期内部失败，`2` 用法或输入失败，`3` MCP transport/协商/关闭失败，`4` 已校验业务失败。成功只写 stdout，失败只写 stderr；`--json` 的成功和失败都保持单行机器可解析输出。
