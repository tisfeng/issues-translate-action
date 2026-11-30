# 修复长文本翻译失败

- 状态：completed
- 创建日期：2026-12-01
- 负责人：Codex
- 关联 Issue/PR：[Easydict PR #1425](https://github.com/tisfeng/Easydict/pull/1425)

## 执行上下文

- **Agent Name:** `Codex`
- **Model ID:** `Unknown`
- **Environment:** `macOS 27.2.1 / Xcode 27.2 (27B52)`

## 背景

[Easydict 翻译运行](https://github.com/tisfeng/Easydict/actions/runs/46484262117)将
5,022 字符的评论作为单段发送，超过 Google 网页翻译的 5,000 字符上限。

## 目标与范围

- 目标结果：长文本分段请求，全部翻译成功后按原顺序合并发布。
- 允许修改路径：`src/`、`__tests__/`、`dist/`、两份用户 README、架构文档及任务记录。
- 同任务 history：`docs/histories/2026-12/2026-12-01-long-translation-chunks.md`
- 用户限制：每个翻译段不超过 5,000 字符，增加边界测试。
- 非目标：推送、发布、触发真实工作流或调用真实翻译服务。
- 验收标准：5,000 字符保留一次请求，超限内容按自然边界拆分，任一分段失败时不会写入 GitHub。

## 工作计划

1. 实现段落、句子和超长单句的切分，接入现有 Action 翻译流程。
2. 补充边界及发布行为测试，更新文档并重新打包。
3. 完成本地验证、审查、归档与提交。

## 风险与决策

- 保留短文本的翻译路径。标题和正文合并后超限时分别翻译，避免拆散内部分隔符。
- 切分时保留段落间空白，强制切分时避开 UTF-16 代理对。

## 进度

- [x] 完成实现与测试。
- [x] 完成验证与审查。

## 验证

- Node 24.12.0 上的 format-check、Jest（72 项）、build、lint、package、bundle 语法检查均通过。
- 本地额外检查了 105 组长文本，验证分段长度、原文重组和 UTF-16 完整性。
- 核对了 bundle 和 source map 中的新模块，以及未变化的 license 和 source map 注册文件。
- 审查覆盖评论和标题调用链、失败路径和生成产物，没有未处理的发现。
- 翻译与 GitHub 写入使用 mock 验证。

## 完成条件

- 实现和边界测试通过，打包产物与源码一致，代码审查完成。
