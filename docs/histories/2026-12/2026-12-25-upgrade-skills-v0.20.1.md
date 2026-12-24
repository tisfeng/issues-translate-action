## 2026-12-25 | 任务：升级共享 Skills 至 v0.20.1

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-25-upgrade-skills-v0.20.1.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.3 (27C47)`

### 用户请求

将现有六项共享 Skill 更新至正式发布的 v0.20.1，保留其他资产，仅本地提交。

### 变更

- 使用 skills@1.5.25 从 v0.16.1 升级六项快照，更新锁文件、来源参考和第三方通知。
- 新版调整了 PR 媒体保留、分支检查和审查流程。

### 设计意图

显式限定安装清单，保持项目自有 release 和 Action 运行时不变。

### 验证

- 核对远程标签与提交，逐文件比较并重算六项 computedHash，结果一致。
- 上游 validate-skills.py 和本地 15 项单元测试通过。双远程无法自动选择目标，显式指定 origin 和 main 后 submit-pr preflight 通过。
- 仅更新受管资产和文档，未执行 Action 构建或真实 workflow。

### 受影响文件

- `.agents/skills/` 下六个受管目录和 `skills-lock.json`
- `docs/references/tisfeng-skills.md`、`THIRD_PARTY_NOTICES.md` 及本次计划与记录

### 后续事项

- None
