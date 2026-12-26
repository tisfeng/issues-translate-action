# 同步编辑后的译文

- 状态：completed
- 创建日期：2026-12-25
- 负责人：Codex
- 关联 Issue/PR：[Easydict #1215](https://github.com/tisfeng/Easydict/issues/1215)

## 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.3 (27C47)`

## 背景

源内容编辑后，旧版 Issue 及评论译文仍显示原内容。

## 目标与范围

- 目标结果：同步 Issue、普通评论和行评译文并发布 v2.12.0。
- 允许修改路径：src、dist、__tests__、action.yml、README 和 docs。
- 同任务 history：`docs/histories/2026-12/2026-12-25-sync-edits.md`
- 用户限制：从远端 main 开始，隔离本地分叉。
- 非目标：操作消费仓库或真实评论。
- 验收标准：按来源和作者更新、清理及去重，错误时保留旧文。

## 工作计划

1. 复用同步逻辑，补全事件和按 ID 入口。
2. 测试、打包、审查并提交，核验远端后发布。

## 风险与决策

编辑时不猜配未标记译文，写前重读来源并要求消费端串行化。

## 进度

- [x] 实现与验证

## 验证

格式、84 项 Jest、构建、Lint、打包通过。独立审查指出的恢复翻译和重试标题问题已补充回归验证。未触发真实事件。

## 完成条件

本地验证和审查完成，发布结果单独回报。
