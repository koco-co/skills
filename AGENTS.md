# AGENTS.md

## 仓库定位

本仓库是由个人维护的 Agent Skills 合集，以单一 Agent Plugin 的形式分发。Plugin 名为 `agent-skills`，可包含多个 Skill；当前收录本地自建的 `grill-me`、`git-dev-workflow`、`repo-health-check`，以及上游同步的 `grill-batch`、`playwright-cli`。

Skill 来源分为两类：

- **上游同步**：在 `sources.json` 中登记来源，由 `scripts/sync-skills.mjs` 生成。
- **本地自建**：直接维护在 `skills/<name>/`，无需登记到 `sources.json`。

## 目录与事实来源

- `skills/<name>/SKILL.md` 是所有 Skill 的正式来源。
- `.agents/skills/` 是供 DeepSeek Harness 使用的完整镜像，由脚本生成。
- `sources.json` 是上游 Skill 的登记表；登记在其中的 Skill 由脚本生成。
- `scripts/sync-skills.mjs` 负责拉取上游、写入 `skills/`，并将所有 Skill 镜像到 `.agents/skills/`。

以下生成文件不应手动编辑：

- `sources.json` 中列出的 `skills/<name>/SKILL.md`
- 由 `sources.json` 的 `files` 映射生成的文件
- `.agents/skills/` 下的全部内容

自建 Skill 的 `skills/<name>/SKILL.md` 可以直接编辑；修改后请运行同步脚本更新镜像。

上游文件应视为只读输入，请勿在本地改写上游 Skill 正文。生成内容保留英文原文，以减少同步时产生的额外差异。

## sources.json

顶层对象以本地 Skill 名称为键。每个条目支持以下字段：

- `repo`：`owner/repo`，必填。
- `ref`：Git ref，必填。
- `frontmatter`：上游 frontmatter 文件路径；省略时与 `body` 相同。
- `body`：上游正文文件路径，必填。
- `files`：可选，上游文件路径到本地路径的映射；本地路径必须位于 `skills/<name>/` 下。

生成时，`name` 会被统一为键名，且 `description` 必须存在。所有路径均须为上游仓库内的相对路径。

新增上游 Skill 的流程：

1. 在 `sources.json` 中增加条目。
2. 运行 `node scripts/sync-skills.mjs`。
3. 在 `THIRD_PARTY_NOTICES.md` 中补充来源、许可证与版权信息。
4. 在 `README.md` 的「已收录」表格中增加一行。
5. 按「校验」一节的说明运行检查。

## Manifest 约定

以下文件应保持 Plugin 名称 `agent-skills`；Plugin manifest 的 `version` 统一为 `0.5.0`，Plugin 的 `description` 使用同一段合集级文案：

- `plugin.json`：Agent Plugins manifest，供 Codex 使用。
- `.antigravity-plugin/plugin.json`：Antigravity manifest。
- `.claude-plugin/plugin.json`：Claude Code Plugin。
- `.agents/plugins/marketplace.json`：Codex 与 Antigravity Marketplace；Plugin 源为 `./`。
- `.claude-plugin/marketplace.json`：Claude Code Marketplace；Plugin 源为 `./`。

Manifest 描述整个合集，不为单个 Skill 单独添加 Manifest。请勿为不同客户端复制 Skill：`skills/` 是 Plugin 唯一的 Skill 源；`.agents/skills/` 仅用于 DSH 等不读取 Plugin Marketplace 的客户端。

## 校验

提交前请运行：

```bash
node --check scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
jq empty sources.json plugin.json .antigravity-plugin/plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json .agents/plugins/marketplace.json
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
```

若已安装 `agy`，请额外运行 `agy plugin validate --strict .`。

## 新增内容

- 上游 Skill：通过 `sources.json` 登记，请勿直接修改生成结果。
- 自建 Skill：创建 `skills/<name>/SKILL.md`，可附加 `agents/`、`assets/` 等文件；运行同步脚本生成镜像。
- 请勿添加与 Skill 无关的组件，也请勿将同一个 Skill 复制到多个客户端目录。

## 同步工作流

`.github/workflows/sync-skills.yml` 在以下情况运行：

- 每天定时运行。
- 手动触发 `workflow_dispatch`。
- `sources.json` 或 `skills/` 的变更推送到 `main` 时。

工作流会重新生成文件，并在有变更时直接提交到 `main`。提交范围仅限 `skills` 与 `.agents/skills`，提交信息使用中文。

## License

本项目采用 MIT License。自建 Skill 按 MIT 分发；上游 Skill 的来源与许可证记录在 `THIRD_PARTY_NOTICES.md`，完整许可证原文保存在 `LICENSES/`。许可证条款保留英文原文。
