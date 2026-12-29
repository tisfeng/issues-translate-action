## 2026-12-29 | 任务：同步六项受管技能至 v0.22.1

**Links:** [归档计划](../../exec-plans/completed/2026-12/2026-12-29-upgrade-skills-v0.22.1.md)、[来源记录](../../references/tisfeng-skills.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.3.1 / Xcode 27.3 (27C47)`

### 用户请求

将本项目已采用的 tisfeng/skills 更新到 v0.22.1，仅在本地集成。

### 变更

- 使用 skills@1.5.25 同步六个受管目录和锁文件，更新来源与第三方通知。
- review-pr 绑定实时目标分支，区分 PR 元数据滞后与真实版本变化。

### 设计意图

保留上游完整快照，避免将项目自有 release 纳入外部同步。

### 验证

- `git ls-remote` 核对标签与提交，31 个文件与上游一致，六项 SHA-256 与锁文件一致。
- `python3 -B -m unittest discover` 分目录运行，git-commit 2 项、review-pr 10 项、
  submit-pr 8 项、worktree-rebase-merge 1 项全部通过。
- Python 语法、Markdown 本地链接、JSON 和 JSONC、`git diff --check` 通过，无受跟踪 TOML。
- 手动检查：release 和 Action 运行时无差异，未运行真实工作流。

### 受影响文件

- `.agents/skills/` 内的六项受管技能、`skills-lock.json`、`THIRD_PARTY_NOTICES.md`
- `docs/references/tisfeng-skills.md`、本记录及关联计划

### 后续事项

- None
