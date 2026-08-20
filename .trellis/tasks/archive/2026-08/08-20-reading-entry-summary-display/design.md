# 阅读条目标题与摘要展示设计

## 1. 设计职责

本任务只修复 Desktop 阅读工作台的展示适配层。Feed `summary` 继续被视为可能包含 HTML 的不可信外部字符串；列表和正文头部消费它时先生成纯文本投影。Entry 契约、SQLite 原始数据、Feed 正文和网页正文抽取均保持不变。

## 2. 真实数据流

```text
RSS item.description
  -> feedsmith string
  -> Entry.summary 原始不可信字符串
  -> HTTP / IPC 现有 Entry 契约
  -> Desktop action schema parse
  -> summaryToPlainText()
  -> React 文本节点
  -> 完整自然换行展示
```

正文继续使用独立链路：

```text
Entry.contentHtml / extracted web HTML
  -> sanitizeEntryContent()
  -> DOMPurify + URL 校验 + media proxy
  -> article pane rich content
```

两条链路不能合并。摘要列表不加载图片或执行富文本，正文也不使用纯文本摘要投影替代已有安全清洗。

## 3. 纯文本投影

在 `packages/desktop/src/lib/entry-content.ts` 增加具名单一职责函数，由同目录单测覆盖：

- 用 `DOMParser.parseFromString(value, 'text/html')` 创建惰性文档，不把结果挂入真实页面。
- 忽略 `script`、`style`、`template`、`noscript` 及其子树，避免把非阅读内容变成可见摘要。
- 在块级元素和 `<br>` 之间保留文本边界，防止相邻段落粘连。
- 通过 DOM 文本节点自然解码 `&quot;`、`&#8230;` 等实体。
- 用 Unicode 空白归一化得到单个可读字符串；空结果按 `null` 展示语义处理。
- 不读取图片 URL，不使用 `innerHTML` 注入，不发网络请求。

## 4. UI 布局

### 来源头部

- 保留现有 eyebrow、标题、按钮及按钮语义。
- 头部允许横向内容换行；标题移除 ellipsis，使用自然换行和单词断行。
- 操作组保持完整按钮，不改文案或命令；空间不足时整体进入下一行，不覆盖标题。

### 条目列表

- 来源名仍允许单行截断，因为它是重复的辅助元数据，不属于用户要求的标题或摘要。
- 文章标题移除 `line-clamp-2`，自然换行完整展示。
- 摘要先投影为纯文本，再移除 `line-clamp-2`，自然换行完整展示。
- 已读状态、时间、作者、选择控件和操作菜单保持原结构。
- 继续消费现有 `--workspace-entry-padding`，不改变 compact/default/relaxed 密度所有权。

### 正文头部

- `article.summary` 使用同一纯文本投影，避免从列表进入正文后再次看到标签源码。
- 正文 rich HTML 保持现有 `sanitizeEntryContent()` 与媒体代理链路。

## 5. 性能与兼容

- 对条目数组的摘要投影使用 memoized derivation，避免选择态或命令态重渲染时重复解析相同 HTML。
- 不增加每行 observer、测量、折叠状态或嵌套交互控件。
- 现有数据库无需迁移；任何历史 HTML summary 在下一次 Renderer 渲染时立即得到纯文本投影。
- 空摘要不创建占位空间；纯文本摘要保持文本和标点。

## 6. 测试边界

| 行为切片 | 公共接口 / 表面 | 动作 | 预期结果 | 真实边界 / mock 边界 |
| --- | --- | --- | --- | --- |
| HTML 摘要投影 | `summaryToPlainText(value)` | 输入 Hackaday 形态的图片 HTML、实体和 read-more 链接 | 只返回可读句子，实体解码，标签/属性/URL 不出现 | 真实 DOMParser；不 mock DOM 或预先给期望纯文本 |
| 非内容节点 | `summaryToPlainText(value)` | 输入 script/style/template/noscript 与正文 | 只保留正文文本，不执行任何内容 | jsdom 真实惰性文档；不挂入页面 |
| 标题与摘要展示 | `EntryListPane` | 渲染长来源标题、长文章标题和 HTML summary | 标题与摘要完整可见，无 clamp/ellipsis，条目仍可打开 | React Testing Library；只 mock既有 action 回调，不 mock展示结果 |
| 正文头部摘要 | `ArticlePane` | 打开含 HTML summary 的条目 | 引用块只显示纯文本，正文仍由已清洗 HTML 渲染 | 复用现有正文 action fixture；不绕过 sanitizeEntryContent |
| 真实可见性 | packaged Electron | 在真实 app.asar 中打开受控长标题/HTML summary 条目 | 截图和 DOM 证明完整换行、无标签源码、按钮可用 | 真实打包产物；不使用静态假页面代替应用 |

## 7. 回滚

- 源码回滚只恢复展示 class 与纯文本投影调用，不触碰数据库或 Entry revision。
- 若布局在窄窗口出现问题，回滚头部换行 class 即可；不能通过恢复标签源码或执行摘要 HTML规避。
