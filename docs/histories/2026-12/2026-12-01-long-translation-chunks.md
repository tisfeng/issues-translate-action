## 2026-12-01 | 任务：修复超限长文本翻译

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-01-long-translation-chunks.md) · [失败运行](https://github.com/tisfeng/Easydict/actions/runs/46484262117)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.2 (27B52)`

### 用户请求

将长文本沿段落或句子边界切分，每段不超过 5,000 字符，全部翻译成功后合并发布，并补充边界测试。

### 变更

- Action 根据段落、句子和空白选择切分点，保留切分处的空白。超长的连续文本可强制切分，同时保留 UTF-16 代理对。
- 同一目标语言的标题和正文在合并后超限时分开请求。任一分段失败或返回空白译文时，中止 GitHub 写入。
- 更新中英文 README 和运行架构文档，重新生成 Action bundle 和 source map。

### 设计意图

短文本继续使用原有翻译请求。长文本依次请求，成功后按原顺序合并；Action 在生成完整结果后才写入 GitHub。

### 验证

- Node 24.12.0 下，`npm run format-check`、`npm test -- --runInBand`（72 项）、`npm run build`、`npm run lint`、`npm run package`、`node --check dist/index.js` 和 `git diff --check` 均通过。
- 本地检查了 105 组额外输入，核对了分段上限和无损重组，以及 bundle 和 source map 中的编译模块。
- 代码审查没有未处理的发现。翻译和 GitHub 写入边界使用 mock 验证。

### 受影响文件

- `src/main.ts`、`src/translation-chunks.ts`、`__tests__/main.test.ts`
- `dist/index.js`、`dist/index.js.map`
- `README.md`、`README_CN.md`、`docs/design-docs/action-architecture.md`

### 后续事项

- 此次交付为本地提交。Easydict 工作流需在新版本发布后更新引用。
