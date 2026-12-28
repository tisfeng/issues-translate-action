# Issues Translate Action  

按配置语言翻译 issue、PR 正文、审查总评、对话评论和代码行评。


## 快速使用    

默认使用 GitHub 自动提供的工作流 token，以 `github-actions[bot]` 身份发表评论，无需手动创建 token 或添加 Secret。
Action 不再内置公共机器人凭据。`github-token` 默认是 `${{ github.token }}`，可省略。
自定义机器人使用 `BOT_GITHUB_TOKEN`，它优先于默认工作流 token；自定义 PAT 的登录名留空时通过 `GET /user` 解析。
自定义 GitHub App installation token 必须同时设置对应的 `BOT_LOGIN_NAME`。

#### 创建一个github action     
> 在仓库的 .github/workflows/ 下创建 issue-translator.yml 如下:   

````
name: 'issue-translator'
on: 
  issue_comment: 
    types: [created, edited]
  issues: 
    types: [opened, edited]
  pull_request_review_comment:
    types: [created, edited]

jobs:
  build:
    concurrency:
      group: translate-${{ github.event_name }}-${{ github.event.comment.id || github.event.issue.number }}
      cancel-in-progress: false
    runs-on: ubuntu-latest
    permissions:
      issues: write
      pull-requests: write
    steps:
      - uses: tisfeng/issues-translate-action@v2.13.1
        with:
          IS_MODIFY_TITLE: false
          # 非必须，默认 false。设为 true 时直接修改翻译后的 issue 标题。
          # 机器人账户必须拥有修改 issue 的权限。
          PRIMARY_LANGUAGE: en
          # 非必须，默认 en。非该语言的内容会翻译为此语言。
          SECONDARY_LANGUAGE: ''
          # 非必须，默认空。配置后，第一语言内容会翻译为该语言。
          # 非必须，自定义机器人翻译评论的前缀。
````

当触发事件是 `pull_request_review_comment` 时，action 会直接在对应的 Files changed review thread 里回复翻译内容。

### 编辑同步与历史译文

同一来源的创建和编辑任务应使用同一并发组。Action 读取最新原文，只更新当前翻译账号发布且来源标记匹配的评论。
清空可译内容后移除对应译文，翻译失败保留旧文。其他机器人的普通评论和行评仍可翻译。
编辑时找不到标记，且同一讨论或行评线程内有该账号的无标记回复且无法排除其为旧译文时，跳过补发，避免重复。
请保持翻译账号不变。人工核实旧译文归属后，可在其首行添加以下标记，下一行起保留原译文。
将示例中的 42 换为 Issue 编号，普通评论和行评分别用 `issue-comment:<评论 ID>` 和
`review-comment:<评论 ID>` 替换 `issue:42`。下次原文编辑时会更新摘要。

```html
<!-- issues-translate-action:issue:42:0000000000000000000000000000000000000000000000000000000000000000 -->
```

### PR 正文和审查总评

以下独立工作流适合正文和有写权限的总评事件。正文也可改用 `pull_request` 的相同活动类型，二选一。
标题或基准分支单独变更时跳过。译文作为普通 PR 评论发布，注明原文链接、作者和总评状态，
不会修改 PR 标题、原文或审批。

### 译文显示

Issue 和 PR 正文默认折叠，回复中的 Issue 译后标题也放在折叠区内。PR 总评、普通评论和行内评论
仅在译文超过 1,000 个 UTF-16 代码单元时折叠。提示和来源不计入长度。
提示区分 Issue、PR、普通评论、审查总评和行内评论。标题与正文目标不同时以正文为准。
例如 `🌐 Automatically translated this issue into English` 或 `🌐 此 Issue 已自动翻译为中文`。
其他目标语言使用英文提示，省略目标语言名称。
折叠时仅在单行摘要显示默认提示，展开后保留来源和显式设置的 `CUSTOM_BOT_NOTE`。
短评论在译文上方显示同一提示，设置自定义提示后则只显示自定义提示和适用的来源信息。

```yaml
name: Translate PR content
on:
  pull_request_target:
    types: [opened, edited]
  pull_request_review:
    types: [submitted, edited]
permissions:
  pull-requests: write
jobs:
  translate:
    runs-on: ubuntu-latest
    concurrency:
      group: pr-text-${{ github.event.pull_request.number }}-${{ github.event.review.id || 'body' }}
      cancel-in-progress: false
    steps:
      - uses: tisfeng/issues-translate-action@v2.13.1
        with:
          SKIP_BOT_AUTHORS: 'true'
```

默认跳过机器人作者，设为 `false` 可允许其他机器人，始终跳过自己。忽略隐藏 HTML 注释、
仅标题和未勾选任务组成的模板。代码、链接地址、图片等保留在本地，可见文本按语言配置送往 Google 翻译。
编辑后更新同一机器人评论，清空或不再需要翻译时移除对应译文。翻译失败保留旧译文。
GitHub 评论写入没有原子更新或创建操作，请按来源串行执行，共用同一个分组，防止并发覆盖。

fork 总评请用只读任务采集 ID，在默认分支的 `workflow_run` 校验上游工作流、事件、成功状态与制品来源后，
向上面的步骤传入 `REVIEW_ID` 和 `REVIEW_PULL_NUMBER`。两者必须为正整数，不能同时传 `REVIEW_COMMENT_ID`。
Action 会从当前仓库重新获取总评，校验所属 PR 和提交状态。只传数字，不信任制品中的正文或作者。
特权任务不要检出或执行 PR 代码、执行制品或将不可信值插入 shell。

### 语言路由

`PRIMARY_LANGUAGE` 和 `SECONDARY_LANGUAGE` 使用 Google Translate 语言代码，
例如 `en`、`zh-CN`、`ja`。

- 不是 `PRIMARY_LANGUAGE` 的内容会翻译为第一语言。
- 已是 `PRIMARY_LANGUAGE` 的内容，在配置 `SECONDARY_LANGUAGE` 时会翻译为第二语言。
- 第二语言为空时，第一语言内容会被跳过。

默认的 `PRIMARY_LANGUAGE: en` 与空的 `SECONDARY_LANGUAGE` 保持原有的
“非英文翻译为英文、英文跳过”行为。若希望英文 review comment 翻译为简体中文，
同时其他语言仍翻译为英文，请配置：

````yaml
PRIMARY_LANGUAGE: en
SECONDARY_LANGUAGE: zh-CN
````

`IS_MODIFY_TITLE` 只决定 `issues(opened)` 事件中翻译后的标题是否直接覆盖原标题；
它不决定标题或评论是否需要翻译。

### 长文本

Action 优先沿段落或句子边界切分长文本，每次翻译请求最多发送 5,000 个字符。
所有分段翻译成功后，才合并发布完整译文。

遇到临时翻译错误，Action 会等待 1 秒，仅重试失败的批次一次。若仍失败，则按原顺序逐条翻译。
任一条最终失败时，Action 会报错并保留旧译文。

### 按 ID 翻译行内评论

同时传入 `REVIEW_COMMENT_ID` 和 `REVIEW_PULL_NUMBER`，即可翻译当前仓库中的行内评论。
Action 从 GitHub 读取原评论并在原线程回复。重跑时跳过摘要未变化的译文。

对于 fork PR，可由只读 workflow 收集 ID，再由默认分支上的 `workflow_run` job
以 `pull-requests: write` 权限调用此入口。除 ID 外，用 `REVIEW_COMMENT_ACTION` 传递经校验的原始事件动作
（`created` 或 `edited`）。省略时保守检查无标记旧回复。按原评论 ID 串行执行，发布任务只从 GitHub 读取评论。

### 译文中的 Codex mention

为防止翻译机器人评论意外调用 Codex，生成评论中的独立 `@codex` 会在 `@` 后插入
零宽空格。它在 GitHub 页面上的显示不变，但不会成为 Codex 指令；需要调用 Codex
时，请手动输入原始命令。


## 高级自定义       

> 通过配置BOT_GITHUB_TOKEN使用自定义的机器人账户   
> 

1. 创建一个github账户作为您的机器人账户   

2. 使用此账户生成对应的token作为BOT_GITHUB_TOKEN      

3. 将BOT_GITHUB_TOKEN = ${token} 作为Secrets BOT_GITHUB_TOKEN = ${token} 配置到您的仓库中

4. 创建一个下面的github action(在仓库的 .github/workflows/ 下创建 issue-translator.yml 如下)         

````
name: 'issue-translator'
on: 
  issue_comment: 
    types: [created, edited]
  issues: 
    types: [opened, edited]
  pull_request_review_comment:
    types: [created, edited]

jobs:
  build:
    concurrency:
      group: translate-${{ github.event_name }}-${{ github.event.comment.id || github.event.issue.number }}
      cancel-in-progress: false
    runs-on: ubuntu-latest
    permissions:
      issues: write
      pull-requests: write
    steps:
      - uses: tisfeng/issues-translate-action@v2.13.1
        with:
          BOT_GITHUB_TOKEN: ${{ secrets.BOT_GITHUB_TOKEN }} 
          # 非必须，填写您的机器人github账户token
          BOT_LOGIN_NAME: your-bot-login
          # 非必须，建议不填写，机器人名称会根据token获取到，若填写，请一定与token对应的github账户名相同
          PRIMARY_LANGUAGE: en
          SECONDARY_LANGUAGE: ''
````


### 认证与权限

默认 token 只用于当前仓库，工作流必须授予 `issues: write` 和 `pull-requests: write`，分别用于 issue/PR conversation 评论及 review thread 回复。
缺少 token 时 action 会在语言检测、翻译和 GitHub 写入前失败。
兼容已有的 `GITHUB_TOKEN` 输入或环境变量；优先级为 `BOT_GITHUB_TOKEN` → `github-token` → `GITHUB_TOKEN` 输入 → `GITHUB_TOKEN` 环境变量。
由于 `github-token` 有默认值，若需使用兼容项，请显式设置 `github-token: ''`；PAT 或自定义 App 凭据应始终通过 `BOT_GITHUB_TOKEN` 配置。
使用默认工作流 token 发表的评论不会再次触发 `issue_comment` 工作流；需要触发后续自动化时请使用自己的机器人凭据。
凭据必须通过 GitHub 自动 token 或 Secrets 提供，不得提交到源码。

## DEMO  

![action-sample](dist/action-sample.png)   

## Who Use the Action?

1. [hertzbeat](https://github.com/dromara/hertzbeat) **Create By Us** - A real-time monitoring system with custom-monitor and agentless.
2. [sureness](https://github.com/dromara/sureness) **Create By Us** - A simple and efficient security framework that focus on protection of API.
3. [go-zero](https://github.com/zeromicro/go-zero) - A cloud-native Go microservices framework with cli tool for productivity.
4. [dashy](https://github.com/Lissy93/dashy) - A self-hostable personal dashboard built for you.
5. [wails](https://github.com/wailsapp/wails) - Create beautiful applications using Go
6. [seata-go](https://github.com/seata/seata-go) - Go Implementation For Seata
7. [rainbond](https://github.com/goodrain/rainbond) - Cloud native multi cloud application management platform
8. [adempiere](https://github.com/adempiere/adempiere) - ADempiere Business Suite done the Bazaar way in an open and unabated fashion.
9. [carbon](https://github.com/golang-module/carbon) - A simple, semantic and developer-friendly golang package for datetime
10. [tabby](https://github.com/Eugeny/tabby) - A terminal for a more modern age
11. [gorse](https://github.com/gorse-io/gorse) - An open source recommender system service written in Go

**Have Fun!**  

