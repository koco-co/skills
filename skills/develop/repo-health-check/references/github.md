# 项目层维度（GitHub）

数据来自 `github_scan.sh` 与 `gh`。按项目性质判断高低：公开开源项目从严；个人工具、内部仓库缺少社区设施只作建议，不为凑齐清单而添加空壳文件或功能。

## 16. Issue、PR、标签与里程碑
- 开放项：`gh issue list` / `gh pr list --state open --limit 200 --json number,title,labels,updatedAt,author`。达到上限时说明只看了前 N 条。
- Issue：重复、长期无回应、已被合并的改动解决但仍开放、缺类型标签、信息不足无法行动。
- 已关闭项：抽查“关闭但未解决”（无关联提交或 PR、被关键词误关）。
- PR：长期停滞、冲突、CI 失败、草稿遗忘、无描述、未关联 Issue。
- 标签：未使用、语义重复、缺颜色或描述、没有类型/优先级体系。里程碑：过期未关。
- 模板与实际 Issue 是否相符。
- 正文和附件里的密钥、个人信息、内网地址（只报编号与类型，不回显）。
- 治理：关闭他人的 Issue / PR 前附说明和理由，不因“陈旧”批量关闭；删标签会从所有 Issue 上摘掉，先记录关联。

## 17. Tags、Releases 与版本
- tag 命名与 SemVer 是否统一（`v1.2.3` 与 `1.2.3` 混用）、轻量与附注 tag 混用、版本跳号或倒退。
- 本地与远端 tag 是否一致（`git ls-remote --tags origin`）；tag 是否指向默认分支可达的提交。
- tag ↔ Release ↔ CHANGELOG ↔ 清单版本号（`package.json`、`plugin.json`、徽章等）四方对照。有多条独立版本线时分别核对。
- Release：说明是否为空、是否遗留草稿、预发布与 Latest 标记是否正确、资产是否齐全且不含敏感或多余文件。
- 默认分支领先最新 tag 很多时，提示是否该发版。
- 治理：已发布的 tag 不移动、不删除重建（下游可能已固定引用），需要修正就发新版本。补写 Release 说明定 P1；创建新 tag / Release 会触发发布流程，定 P0，先查工作流的触发条件。

## 18. 仓库门面与设置
**门面**
- About 描述（一句话说清用途）、Homepage、Topics（小写连字符，最多 20 个，选实际相关的）。
- 社区档案（`gh api repos/{owner}/{repo}/community/profile`）：README、LICENSE、CONTRIBUTING、行为准则、SECURITY、模板。文件内容质量归维度 2。
- Social preview 图无法从公开 REST 接口读取，列为人工核对项。
- Wiki / Projects / Discussions 开着但空置；Pages 链接失效；Packages 与版本脱节。

**合并与分支设置**
- 默认分支名；允许的合并方式是否符合历史风格；合并后自动删分支；Squash 提交标题来源。
- 默认分支有无分支保护或 Ruleset（两套都查：`/branches/{branch}/protection` 与 `/rules/branches/{branch}`）：禁强推、禁删除、要求 PR 与状态检查。要求的检查名须与工作流 job 实际名称一致。单人仓库不建议要求他人审批。
- Ruleset 匹配范围是否误伤功能分支。

**安全与权限**（需要管理员权限，拿不到就记“未能检查”）
- Secret scanning、Push protection、Dependabot alerts 与 updates、Code scanning、私密漏洞报告。告警只统计数量与级别，不回显密钥值。
- Actions：默认 `GITHUB_TOKEN` 权限、能否批准 PR、允许的 Action 来源；长期失败或被禁用的工作流。
- Secrets / Variables 只看名称，找无人引用或被引用却不存在的。
- Deploy key、Webhook、协作者与应用：多余或权限过大。Webhook URL 可能带凭据，只写域名。

**治理**：`gh repo edit --description / --homepage / --add-topic` 等属 P1；可见性、权限、保护规则、安全开关属 P0。可见性变更与仓库改名、转移只给建议，不代为执行。改保护规则前导出原配置。
