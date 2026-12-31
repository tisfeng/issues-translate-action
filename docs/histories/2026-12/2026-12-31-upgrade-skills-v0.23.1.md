## 2026-12-31 | 任务：升级受管技能至 v0.23.1

**Links:** [归档计划](../../exec-plans/completed/2026-12/2026-12-31-upgrade-skills-v0.23.1.md)、[来源记录](../../references/tisfeng-skills.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.3.1 / Xcode 27.3 (27C47)`

### 用户请求

同步六项受管技能，核对 PR 模板，仅在本地集成。

### 变更

- 用 skills@1.5.25 升级六项锁定版本，只有 submit-pr 的内容哈希改变。
- 同步演示说明与媒体缺口检查，更新版本来源与第三方通知。

### 设计意图

仓库没有独立的 GitHub 默认 PR 模板，沿用技能内置模板，保留项目自有发布技能和 Action 依赖。

### 验证

- 固定 tag 的 31 个文件逐一匹配，六项 computedHash 一致。
- Python 3.12.3 分目录运行 unittest，共 23 项通过。检查本地文档链接、JSON、Python 语法和空白。
- 未改运行时代码，未运行 Action 构建、打包或真实工作流。

### 受影响文件

- `.agents/skills/submit-pr/`、`skills-lock.json`
- `THIRD_PARTY_NOTICES.md`、`docs/references/tisfeng-skills.md` 及本任务计划和记录

### 后续事项

- 如有旧版生成的 PR 创建计划，执行前需重新生成，因新版计划摘要包含媒体状态。
