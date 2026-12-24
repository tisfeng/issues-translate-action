## 2026-12-25 | 任务：同步 Issue 和评论编辑

**Links:** [计划](../../exec-plans/completed/2026-12/2026-12-25-sync-edits.md)、[Easydict #1215](https://github.com/tisfeng/Easydict/issues/1215)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.3 (27C47)`

### 用户请求

补齐编辑同步并发布 v2.12.0，隔离本地 main 的无关提交。

### 变更

- Issue、普通评论和行评与 PR 正文、总评共享匹配和写入流程。行评支持直接事件和按 ID 读取。
- 增加编辑、历史标记、并发、失败恢复测试和双语配置说明。

### 设计意图

以当前账号、来源与摘要识别译文，写前重读。首次发布遇到原文变化可重试一次。
编辑时无法排除旧译文则跳过新建，保留人工确认后添加标记的迁移路径。

### 验证

- `npm run format-check`、`npm test -- --runInBand`（84 项）、`npm run build`、`npm run lint`、`npm run package` 均通过。
- 手动检查：输入、事件、打包入口与示例。未实际触发工作流或调用翻译服务。

### 受影响文件

- `src/`、`__tests__/main.test.ts`、`action.yml`、`dist/index.js` 及其 source map。
- 中英文 README、开发规则、架构文档和本次计划。

### 后续事项

发布后由消费仓库启用 edited 并按来源串行化，核实历史译文再迁移。
