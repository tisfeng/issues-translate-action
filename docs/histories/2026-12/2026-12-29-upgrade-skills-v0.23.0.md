## 2026-12-29 | 任务：升级六项受管技能至 v0.23.0

**Links:** [归档计划](../../exec-plans/completed/2026-12/2026-12-29-upgrade-skills-v0.23.0.md)、[来源记录](../../references/tisfeng-skills.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.3 (27C47)`

### 用户请求

将本项目已采用的 tisfeng/skills 升至 v0.23.0，仅本地提交。

### 变更

- 同步六项锁定版本及来源记录、第三方通知。仅 git-commit 的文件内容改变。
- 提交正文按背景、变更、影响排列，复杂取舍可追加第四段。琐碎修改仅写标题时须传 `--short`。

### 设计意图

保留上游完整快照。项目没有额外的旧模板或校验调用，自有 release 保持原样。

### 验证

- 逐文件比对指定提交的 31 个文件，重算六项 SHA-256，均与锁文件一致。
- `python3 -B -m unittest discover` 分目录通过 git-commit 4 项、review-pr 10 项、
  submit-pr 8 项、worktree-rebase-merge 1 项。
- 手动检查：Action 运行时无改动，未触发真实工作流。

### 受影响文件

- `.agents/skills/git-commit/`、`skills-lock.json`、`THIRD_PARTY_NOTICES.md`
- `docs/references/tisfeng-skills.md`、本记录和关联计划

### 后续事项

- None
