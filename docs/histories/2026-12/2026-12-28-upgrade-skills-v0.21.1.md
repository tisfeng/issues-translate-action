## 2026-12-28 | 任务：升级受管技能至 v0.21.1

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-28-upgrade-skills-v0.21.1.md)、
[上游发布](https://github.com/tisfeng/skills/releases/tag/v0.21.1)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.3.1 / Xcode 27.3 (27C47)`

### 用户请求

升级现有六项受管依赖并在本地集成，保护项目专属技能。后续授权解决冲突并推送。

### 变更

- 通过 `skills@1.5.25` 从 v0.11.0 升级到 v0.21.1，同步内置 PR 模板、脚本、测试与 lock。
- 更新来源记录，修正第三方通知中滞留的 v0.6.2 版本号。
- 远端已升级至 v0.20.1。变基时保留远端业务改动和现行规则，合并本地三次旧版升级的历史记录，
  避免将远端技能降级后再升级。

### 设计意图

按现有清单安装上游完整目录，使脚本与模板一致，保留项目自有的 `release`。

### 验证

- 远端 tag 和提交与指定值一致。31 个文件与固定提交一致，六项 SHA-256 与 lock 一致。
- 四个测试目录共 18 项 unittest 通过。Python 语法、JSON、相对链接和 `git diff --check` 通过。
- 独立审查未发现可证实的宿主兼容或范围问题。未改动 Action，未运行打包或真实工作流。

### 受影响文件

- `.agents/skills/` 下六项受管技能与 `skills-lock.json`
- `docs/references/tisfeng-skills.md`、`THIRD_PARTY_NOTICES.md` 与本任务记录
- `docs/histories/2026-11/` 下 v0.9.3、v0.10.0 和 v0.11.0 的本地升级记录

### 后续事项

- None
