# `tisfeng/skills` 来源参考

- 核对日期：2026-12-29。
- 来源：`https://github.com/tisfeng/skills`。
- 采用版本：[v0.23.0](https://github.com/tisfeng/skills/releases/tag/v0.23.0)。
- annotated tag object：`1cbe60e26e7ba5271ec7ffbbcd30e2411f14302b`。
- peeled commit：`6bf21089dcb3ea0c02c309e2be6793c3818ddabb`。
- Tag 签名状态：annotated、unsigned；核验时同时固定 tag 和 peeled commit。
- Skills 安装器：`skills@1.5.25`。

## 采用范围

同步 `code-maintenance`、`git-commit`、`review`、`review-pr`、`submit-pr` 与
`worktree-rebase-merge` 六个完整 Skill 目录；`fireworks-tech-graph` 不在采用范围内。

旧版 `code-simplifier` 已并入 `code-maintenance`。升级后如需处理旧的审查线程计划，
请重新运行 `collect` 并根据最新讨论填写每条决策的 `expected_thread_fp`。

## 已核验安装形式

`skills@1.5.25` 没有 `--cwd` 选项，必须从目标仓库根目录执行。使用独立的
`npm_config_cache`，避免依赖全局 npm 缓存权限：

```bash
npx -y skills@1.5.25 add \
  https://github.com/tisfeng/skills/tree/v0.23.0 \
  --skill code-maintenance git-commit review review-pr submit-pr worktree-rebase-merge \
  --agent codex --yes --copy --full-depth

# 从仍安装旧名称的版本升级时执行一次
npx -y skills@1.5.25 remove code-simplifier --yes
```

`skills-lock.json` 记录 tag、入口路径和内容哈希。同步后重算六个目录并与固定 tag 的 tracked
tree 比对，同时运行受影响 Skill 的测试与静态检查。`submit-pr` 需要 Python 3.10 或更高版本；
同一任务的 `plan` 与 `apply` 使用同一个已核验解释器。

本次比对固定提交的 31 个文件，包括 `submit-pr/assets/pull_request_template.md`。
六项内容哈希均与 lock 一致。使用 Python 3.12.3 分别对四个含测试的技能运行
`python3 -B -m unittest discover -s <技能目录>/tests`，23 项测试通过，其中 git-commit 4 项。

## 重新核对条件

- 发布新的统一版本。
- 安装器版本、lock 格式或 Skill 集合发生变化。
- 上游重新引入平台专属资产，或项目规则无法覆盖某项必要差异。
