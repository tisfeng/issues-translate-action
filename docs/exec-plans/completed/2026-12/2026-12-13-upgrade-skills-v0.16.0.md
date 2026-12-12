# 升级共享 Skills 至 v0.16.0

- 状态：completed
- 创建日期：2026-12-13
- 负责人：Codex
- 关联 Issue/PR：无

## 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.2 (27B52)`

## 背景

当前固定在 v0.7.2，需要同步新版巡检与 PR 审查流程。

## 目标与范围

- 目标结果：将六个共享 Skill 固定到 v0.16.0。
- 允许修改路径：`.agents/skills/ 下的六个受管目录`、`skills-lock.json`、`docs/agents/README.md`、`docs/references/tisfeng-skills.md`、`THIRD_PARTY_NOTICES.md` 及本次计划和历史记录。
- 同任务 history：`docs/histories/2026-12/2026-12-13-upgrade-skills-v0.16.0.md`
- 用户限制：仅更新相关依赖。
- 非目标：不修改产品或其他来源，不推送本项目。
- 验收标准：目录、锁文件和上游一致，相关测试通过。

## 工作计划

1. 核对旧快照与上游标签，按固定版本安装六个 Skill。
2. 同步来源文档，复核锁文件、目录内容与本地测试。

## 风险与决策

- 通过安装器移除旧 code-simplifier，避免与 code-maintenance 并存。
- 旧线程计划缺少指纹，执行前须重新采集并复核。

## 进度

- [x] 同步版本并完成验证。

## 验证

- 六个目录与 v0.16.0 的文件及锁定哈希一致，10 项 Skill 测试、文档链接、脚本语法、JSON 和 `git diff --check` 均通过。未修改运行时，未执行产品构建。

## 完成条件

- 版本、受管目录和安装记录一致，验证通过且无范围外改动。
