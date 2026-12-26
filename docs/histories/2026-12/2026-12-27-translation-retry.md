## 2026-12-27 | 任务：恢复临时失败的批量翻译

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-27-translation-retry.md) · [Easydict 失败任务](https://github.com/tisfeng/Easydict/actions/runs/51983806873/job/160726140899)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.3 (27C47)`

### 用户请求

为普通评论、长文和 PR Markdown 增加有限重试与单条降级，避免部分发布和重复写入。

### 变更

- 在合入 ecf82add 后统一翻译调用，临时失败等待 1 秒重试一次，仍失败则按顺序逐条请求。
- 校验译文数量、缺项和空白，保留 HTTP 状态及最终失败的批内序号。更新双语说明、测试和运行产物。

### 设计意图

只恢复失败批次。单条请求关闭自动回退，避免再次触发批量调用。完整译文交给原有同步流程。

### 验证

- npm ci 遇到既有 peer 依赖冲突，使用 `npm ci --legacy-peer-deps` 安装，未改锁文件。
- `npm run format-check`、`npm test -- --runInBand`（86 项）、`npm run build`、`npm run lint`、`npm run package` 和 `git diff --check` 通过。
- 手动检查：锁定依赖离线复现空响应项，确认字符串单条请求不会自动回退。核对 bundle 和 source map，独立审查通过。

### 受影响文件

- `src/translate.ts`、`src/main.ts`、`src/pr-markdown.ts`、`__tests__/main.test.ts`、`__tests__/pr-translation.test.ts`
- `dist/index.js`、`dist/index.js.map`、双语 README、架构文档及执行计划

### 后续事项

- 未调用真实翻译服务或触发工作流，未推送或发布。
