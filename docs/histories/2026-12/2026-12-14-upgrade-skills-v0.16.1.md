## 2026-12-14 | 任务：升级共享 Skills 至 v0.16.1

**Links:** [执行计划](../../exec-plans/completed/2026-12/2026-12-14-upgrade-skills-v0.16.1.md)

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.2 (27B52)`

### 用户请求

将本项目六个共享 Skill 从 v0.16.0 升级至 v0.16.1，仅本地提交。

### 变更

- 使用 skills@1.5.25 同步固定标签，更新锁文件、来源参考和第三方通知。
- 仅 submit-pr 的两份说明有内容变化，补充关联 Issue 核查及授权跟进流程。

### 设计意图

保留原有安装范围和项目自有 release，确保离线快照与上游一致。

### 验证

- 核对标签对象和目标提交，六个目录的文件内容及 computedHash 均匹配。
- 上游校验脚本及本地 10 项 Skill 单元测试通过。运行时未变，未执行产品构建。

### 受影响文件

- `.agents/skills/submit-pr/SKILL.md`、`.agents/skills/submit-pr/references/workflow.md`
- `skills-lock.json`、`docs/references/tisfeng-skills.md`、`THIRD_PARTY_NOTICES.md`
- 本次执行计划及历史记录

### 后续事项

- None
