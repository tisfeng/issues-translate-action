## 2026-12-28 | 任务：按来源和目标语言统一自动翻译提示

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-28-translation-notices.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.3.1 / Xcode 27.3 (27C47)`

### 用户请求

让五类来源的译文明确说明自动翻译对象，折叠时只在摘要显示默认提示。

### 变更

- 按来源区分中英文提示，其他目标语言使用不指定语言的英文提示。
- 更新布局版本、测试、双语示例、架构说明及 Action 入口产物。

### 设计意图

保持已有来源键、折叠条件和自定义提示行为，旧回复下次同步时可原位更新。

### 验证

- `npm ci --legacy-peer-deps` 解决既有 peer 依赖安装冲突，锁文件未变。
- `npm run format-check`、`npm test -- --runInBand`（85 项）、`npm run build`、
  `npm run lint`、`npm run package`、`git diff --check` 通过。
- 手动检查：核对 bundle，额外验证 45 组来源、语言及长度组合，独立审查未发现缺陷。

### 受影响文件

- `src/{main,pr-translation,sync-reply,translation-reply}.ts`
- `__tests__/{main,pr-translation}.test.ts`、`dist/index.js` 和 source map
- 双语 README、`docs/design-docs/action-architecture.md` 及计划与历史记录

### 后续事项

- 未运行真实工作流或发布测试评论。
