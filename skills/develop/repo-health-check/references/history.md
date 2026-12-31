# 维度 15：Git 历史、提交与分支

历史默认**只报告、不改写**。改写已推送历史会打断所有协作者和既有引用，只有用户明确要求时才给出步骤。

## 提交
- `git log --format='%h %an <%ae> %s' -n 200`：信息是否遵循仓库约定（如 Conventional Commits）、有无 `wip` / `update` / `fix` 之类无信息标题、混杂多件事的巨型提交。
- 作者身份：同一人多个姓名或邮箱（建议 `.mailmap`）；个人邮箱、本机主机名暴露（建议改用 GitHub noreply 地址，仅影响以后的提交）。
- 直接提交到默认分支是否违反仓库自己的协作约定；签名要求是否被遵守。
- 结论以“今后如何约束”为主：commitlint、PR 标题校验、Ruleset。

## 历史内容
- 密钥：`gitleaks git --redact .`。没有 gitleaks 时可用 `git log --all -G'<模式>' --format='%h %ad %s'` 只定位提交，**不加 `-p`**，避免回显值；并注明覆盖有限。
- 大对象：`git rev-list --objects --all | git cat-file --batch-check='%(objecttype) %(objectname) %(objectsize) %(rest)' | sort -k3 -rn | head -n 20`。
- 浅克隆（`git rev-parse --is-shallow-repository` 为 true）时历史结论无效，记“未能检查”或征得同意后 `git fetch --unshallow`。

## 分支与其他引用
分别看本地与远程：
- 已合入默认分支：`git branch --merged origin/<默认>`、`git branch -r --merged origin/<默认>`。
- Squash / Rebase 合并的分支不会出现在 `--merged` 里，要对照 PR 状态（`gh pr list --state merged --json headRefName,headRefOid,number`），且分支末端等于该 PR 的 `headRefOid`，否则合并后还有新提交。
- 长期未更新（如超过 90 天）、上游已删除（`git branch -vv` 显示 gone）、领先未推送、命名不合约定。
- `git stash list`、`git worktree list`、游离的未推送提交：属于用户的工作，只列出，不清理。
- 多余远端、指向错误的 `origin/HEAD`。

## 删除分支的条件（P0）
同时满足：已确认合入（上述任一方式）、没有开放中的 PR 以它为 head 或 base、不是默认/发布/受保护分支（如 `main`、`release/*`、`gh-pages`、工作流生成的 `dist`）、没有被工作流或部署引用、不被任何 worktree 检出。删除前把“分支名 → 完整 SHA”清单存到仓库外。
