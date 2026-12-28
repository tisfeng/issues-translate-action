## 2026-12-28 | 任务：统一译文折叠并准备 v2.13.0

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-28-collapse-translations.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.3.1 / Xcode 27.3 (27C47)`

### 用户请求

统一正文和评论的译文展示，保留同步、自定义提示和 Markdown，发布新版 Action。

### 变更

- 正文和随回复发布的标题始终折叠，三类评论仅在译文超过 1,000 个 UTF-16 单元时折叠。
- 按目标语言显示摘要，保留来源与显式提示，更新双语示例、测试和运行包。

### 设计意图

共用格式化函数避免各入口展示规则分叉。更新布局摘要，保留首行来源键以原位同步。

### 验证

- 既有 ESLint peer 冲突使用 `npm ci --legacy-peer-deps` 安装，未改锁文件。
- `npm run format-check`、`npm test -- --runInBand`（85 项）、build、lint、package 和 diff 检查通过。
- 手动检查：核对 bundle、source map 和 24 组格式组合，独立审查无可证实缺陷。
- 未触发真实翻译、评论或工作流。

### 受影响文件

- `src/`、`__tests__/`、`dist/index.js` 及映射、双语 README、架构文档、计划与本记录。

### 后续事项

- 随 main 发布 v2.13.0，远端标签、Release 与归档核验结果见交付回执。
