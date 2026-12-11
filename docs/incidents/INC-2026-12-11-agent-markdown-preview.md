# INC-2026-12-11：Agent 对话列表泄漏 Markdown 标记

Android 截图中，Agent 会话标题下的助手回复摘要以 `## 先给结论` 开头。详情页的助手正文原本就通过原生富文本组件渲染；此次证据及修改只涉及单行摘要。

SQLite 查询原先先截断最新消息的 Markdown 源码；列表只去除两种加粗标记。现在在同一工作区内读取最新非空消息的有限样本及角色，并使用已有 Markdown lexer 生成可读摘要后再截断。用户消息保持原符号，历史消息和详情正文不写入或迁移。

回归：`tests/unit/ai/conversation-preview.test.ts`、`tests/unit/ai/sqlite-ai-store.test.ts`。
