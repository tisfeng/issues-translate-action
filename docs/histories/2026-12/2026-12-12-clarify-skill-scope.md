## 2026-12-12 | 任务：澄清外部 Skill 的采用范围

**Links:** 无

### 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.2 (27B52)`

### 用户请求

删除外部 Skill 说明中容易被理解为禁止使用子代理的表述。

### 变更

- 同步删除治理规则和来源说明中的项目级子代理限制。
- 保留 `fireworks-tech-graph` 的范围说明和上游移除子代理资产的版本记录。

### 设计意图

让外部 Skill 的同步范围与运行时的任务委派相互独立。

### 验证

- `git diff --check` 和文档相对链接检查通过。
- 重算六个受管 Skill 的目录哈希，均与 `skills-lock.json` 一致。

### 受影响文件

- [治理规则](../../agents/README.md)
- [来源说明](../../references/tisfeng-skills.md)

### 后续事项

None
