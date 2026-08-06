# AI 用量计量调研

## 结论

用量系统需要区分两种数字：

1. **调用前估算**：用于输入范围预检和预算提示，不作为最终账单真相。
2. **调用后实测**：以供应商响应的 `usage` 或供应商用量接口为准，写入不可变本地账本。

不能只用本地 tokenizer 反推真实费用。消息包装、工具调用、缓存、推理 token、图片和供应商内部转换都会造成偏差。

## 可用工具

### 供应商原生能力

- OpenAI 调用响应与 Usage API 能提供 input、output、cached、reasoning 和 total token 等字段；组织 Usage/Costs API 更适合账单核对，但可能需要更高权限的管理 Key，不能要求普通模型连接提供。
- Anthropic 提供 Message Token Counting API，可在调用前估算结构化消息、system prompt、工具、图片和 PDF 的输入 token；官方仍说明它是估算值，最终用量应以真实调用响应为准。
- OpenRouter 的响应直接包含原生 tokenizer 统计、缓存/推理 token 与 cost，适合直接写入本地调用账本。
- 普通 OpenAI-compatible 服务至少尝试解析标准 `usage`，缺失或结构不兼容时明确记录 `unknown`。

### 本地估算

- OpenAI 官方 `tiktoken` 适合 OpenAI 模型调用前估算，但当前仓库没有该依赖，且官方实现主要是 Python/Rust；在 Bun/TypeScript 中引入绑定或兼容实现前需要单独验证打包体积和模型映射。
- 仓库现有 `@huggingface/tokenizers` 来自本地 embedding runtime，只对应已打包的本地检索模型，不能用来估算任意远程供应商模型。
- Claude 应优先使用官方 Token Counting API；第三方 Claude tokenizer 对新模型可能不精确。

### 完整观测平台

- Langfuse 能摄取 provider usage，按模型定义推断成本，并提供聚合 Dashboard；但它会引入额外观测服务、数据传输和运维边界。
- LiteLLM 能统一多供应商和价格表，但在当前 Bun/Electron 架构中引入网关会扩大运行时与部署面。
- 本项目首版建议保持 local-first：自行记录窄用量事件和聚合查询，不把 Langfuse/LiteLLM 设为运行必需。未来可以增加显式可选的导出或观测适配。

## 推荐数据来源优先级

1. 供应商随本次响应返回的 token 与 cost。
2. 供应商可用量查询接口返回的可关联结果。
3. 官方 token-count 接口返回的估算。
4. 与模型版本匹配的本地 tokenizer 估算。
5. 以上都不可用时记录 `unknown`，禁止按字符数伪造 token。

每条用量事件需要同时记录 `measurementSource`、供应商/模型标识和原始字段的严格脱敏规范，Dashboard 必须区分 `reported`、`estimated` 与 `unknown`。

