# 代码复用思考指南

## 写代码前

先用 `rg` 搜索相同字段、schema、channel、响应形状和组件结构。重点确认：

- 跨包结构是否已经由 `@agent-collab/contracts` 拥有。
- Electron channel 是否已经在 `packages/desktop/src/constants/index.ts` 定义。
- HTTP 错误是否可以复用 `packages/server/src/http/responses.ts`。
- UI 基础元素是否已经存在于 `packages/desktop/src/components/ui/`。

## 何时抽取

- 同一跨边界结构出现第二个生产者或消费者时，把解码和类型放到拥有该边界的包。
- 三处出现相同的纯逻辑，或一处逻辑复杂到需要独立测试时，抽取具名函数。
- 只使用一次的简单表达式不要为了“通用”提前抽象。

## 禁止的重复

- 在服务端和桌面端各手写一份同形接口。
- 在多个文件里散落产品名、IPC channel 或默认端口。
- 复制 CLI 参数处理到 bin 启动器。
- 复制页面结构制造只改文案的组件。

提交前再次用 `rg` 搜索新增的常量和值，确认没有遗漏消费者。
