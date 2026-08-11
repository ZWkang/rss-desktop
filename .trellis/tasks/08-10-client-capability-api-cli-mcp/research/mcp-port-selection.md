# MCP 默认端口选择

## 结论

- 首版默认 MCP endpoint：`http://127.0.0.1:49051/mcp`。
- 端口允许用户在 Settings 高级分区修改。
- 端口冲突返回稳定 `MCP_PORT_IN_USE`，不得静默使用随机端口。

## 证据

- IANA 将 `1024-49151` 定义为 User Ports，将 `49152-65535` 定义为 Dynamic/Private Ports。
- IANA 当前登记表把 `49002-49149` 标记为 Unassigned，`49051` 位于该区间。
- 当前仓库业务 server 的开发默认端口是 `8787`，打包业务 sidecar 使用端口 `0` 由系统分配；`49051` 不与现有产品端口合同重叠。
- 规划时本机没有进程监听 TCP `49051`；这只能说明当前环境，不是未来无冲突保证。

官方来源：

- <https://www.iana.org/assignments/service-names-port-numbers/service-names-port-numbers.xhtml>

## 边界

- 选择高位、当前未分配端口只能降低常见冲突概率，不能提供认证或访问控制。
- 首版安全边界是仅绑定 `127.0.0.1`、严格 `Origin` 校验和最小 tool surface；首版明确不提供客户端认证，因此必须向用户提示本机其他进程可直接调用。
