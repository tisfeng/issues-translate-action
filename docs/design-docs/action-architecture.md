# Action 运行架构

## 目标与入口

本项目是 Node 24 GitHub Action。[`action.yml`](../../action.yml) 将运行时入口指向
被跟踪的 `dist/index.js`；该产物由 `src/main.ts` 经 TypeScript 与 `ncc` 打包而来。

## 事件到翻译的流程

1. `run()` 接受 `issues(opened/edited)`、`issue_comment(created/edited)` 和
   `pull_request_review_comment(created/edited)`。行评也可传 `REVIEW_COMMENT_ID`、
   `REVIEW_PULL_NUMBER` 与可选的 `REVIEW_COMMENT_ACTION`（created 或 edited）。
2. [来源读取](../../src/comment-source.ts) 通过当前仓库 API 获取最新正文、作者和标题，
   校验编号与评论归属。行评使用原评论 ID 作来源、顶层评论 ID 作回复目标。
3. `getTranslationTarget()` 先调用 `getLanguageDetectionText()` 生成检测副本：保留 Markdown
   可见文字，忽略 URL、代码、链接目标和 commit SHA 等技术噪声。若 Latin 技术词可能压过
   有充分证据的中日韩文字，Unicode script 规则优先返回对应检测代码；Han-only 的中日歧义
   仍回退给 `franc-min`。不是 `PRIMARY_LANGUAGE` 的内容翻译为第一语言；第一语言内容在
   配置 `SECONDARY_LANGUAGE` 时翻译为第二语言，否则跳过。无法判断时仍尝试翻译为第一语言。
4. `langs` 将 Google Translate 语言代码归一化为 `franc-min` 的检测代码，并为中文等
   宏语言补充别名，避免直接比较 `en` 与 `eng`、`zh-CN` 与 `cmn`。
5. 标题和评论分别选择目标语言。目标相同且加上内部 `@@====` 分隔符后仍在 5,000 字符以内时，
   合并为一次批量翻译，其余情况分别翻译。超限文本优先沿段落、句子或空白切分，兜底切分保留
   UTF-16 代理对。每个请求最多发送 5,000 个 UTF-16 代码单元。各段依次翻译并按原顺序合并，
   恢复分段处的空白。所有翻译成功后才执行 GitHub 写入。
   [翻译请求](../../src/translate.ts)统一处理普通评论、长文分段和 PR Markdown 批次。
   请求失败、译文缺项或为空时，等待 1 秒后重试该批次一次，仍失败则逐条串行翻译。
   HTTP 4xx（408、429 除外）直接报错。逐条请求传入字符串并同时设置
   `forceBatch: false` 和 `fallbackBatch: false`，避免[依赖自动回退到批量接口](https://github.com/AidanWelch/google-translate-api/blob/1917916bfdaea75bf8202b8661e7c25f415b9efc/lib/translation/translate.cjs#L8-L16)。
   任一单条请求失败时报告批内序号并终止，不重试 GitHub 写入。
6. [`src/github-auth.ts`](../../src/github-auth.ts) 在处理内容前解析凭据：自定义
   `BOT_GITHUB_TOKEN` 优先，否则使用默认 `${{ github.token }}` 的 `github-token`，
   再兼容 `GITHUB_TOKEN` 输入或环境变量；无 token 立即失败。默认工作流 token 使用
   `github-actions[bot]`，自定义 PAT 通过 `GET /user` 查询身份，自定义 GitHub App
   必须显式设置 `BOT_LOGIN_NAME`。机器人自身产生的事件在语言识别前跳过。翻译结果
   用于更新标题或生成机器人回复，仅 NFC 或换行编码不同的译文视为无变化，不会写回 GitHub。
7. [统一格式化](../../src/translation-reply.ts)将 Issue 与 PR 正文及随回复发布的译后标题折叠。
   总评、普通评论与行评按译文的 UTF-16 长度判断，超过 1,000 才折叠。摘要优先使用实际译出的
   正文目标语言，仅有标题时使用标题目标。来源和自定义提示随内容折叠，默认提示按五类来源区分。
   折叠时默认提示只出现在摘要，短评论使用自定义或默认提示。中英文之外的目标使用不标语言的英文提示。
   首行标记留在折叠区外，摘要包含布局版本，重跑可原位更新旧格式。
8. 生成评论后、写回 GitHub 前会在独立的 `@codex` 的 `@` 后插入零宽空格。页面仍显示
   原有文字，但自动译文不会成为 Codex 指令；该处理覆盖 issue 评论和 review thread 回复。

## 主要边界

- `src/main.ts` 是手写行为事实源；`__tests__/main.test.ts` mock GitHub、翻译和语言检测
  依赖，验证事件、格式、识别与翻译辅助逻辑。
- Markdown 原文用于翻译和回写。检测副本仅移除技术噪声，避免图片/链接地址、代码或 SHA
  将可见正文误判为另一种语言；清理后的文本绝不用于翻译或回写。
- `dist/` 是被跟踪的发布运行时，不是手工维护的源码。变更源码或 runtime dependency 后
  必须重新打包。
- 当前 `.github/workflows/action-test.yml` 会在真实 GitHub 事件中运行本 Action；它不是
  无副作用的常规 CI。

## 译文同步

[同步模块](../../src/sync-reply.ts) 按账号和首行标记分页匹配，行评还校验线程。
Issue 使用 `issue:<编号>`，普通评论与行评使用 `issue-comment:<ID>` 和 `review-comment:<ID>`。
来源快照、语言及输出配置共同生成 SHA-256 摘要。写前重读来源，首次发布若遇编辑最多重试一次。
保留最早的匹配评论，更新成功后清理重复项。没有翻译目标时删除，翻译失败时保留。
编辑或未说明动作的 ID 入口找不到匹配且同账号有无法确认早于原文的无标记回复时跳过补发。
旧行评 ID 标记可直接升级，其余旧译文需人工核实后添加标记，见 [迁移说明](../../README_CN.md)。
仅新建 Issue 可直接改标题。消费端需按来源串行执行，避免最终读取到写入之间的竞争。

## PR 正文和总评同步

`pull_request_target` 或 `pull_request` 的 opened、正文 edited，以及 `pull_request_review`
的 submitted、edited 进入 [PR 同步模块](../../src/pr-translation.ts)。显式入口使用
`REVIEW_PULL_NUMBER` 配合 `REVIEW_ID`（总评）或 `REVIEW_COMMENT_ID`（原有行评），两种 ID 互斥。
同步模块只从当前仓库读取原文，校验总评 ID、所属仓库、PR 和提交状态。默认过滤 Bot 和自身。

[Markdown 解析](../../src/pr-markdown.ts) 使用 Lezer 的 GFM 语法树定位代码、图片和链接目标，
排除隐藏注释。仅对正文片段执行语言路由和分批翻译，保留原结构。原有事件仍翻译完整 Markdown。
普通 PR 评论首行记录来源和原文、状态、目标语言与说明的摘要。分页匹配作者登录名和标记，
重复执行复用已有译文。写前重读来源，创建后复查并保留最早的评论，清空时删除对应译文。
消费端按来源串行化以覆盖读取和写入间的竞态窗口。整个过程不修改 PR、审批或行评线程。
