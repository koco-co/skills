# AGENTS.md

## 仓库定位

个人维护的 agent skill 合集，以一个 agent plugin 的形式分发。plugin 名为 `agent-skills`，可包含多个 skill；当前收录 `grill-me`。

skill 有两种来源：

- **上游同步**：在 `sources.json` 登记，`scripts/sync-skills.mjs` 自动生成。
- **自建**：直接写在 `skills/<name>/`，不登记到 `sources.json`。

## 目录与事实来源

- `skills/<name>/SKILL.md` 是所有 skill 的正式来源。
- `.agents/skills/` 是供 DeepSeek Harness 使用的完整镜像，由脚本生成。
- `sources.json` 是上游 skill 的登记表；出现在其中的 skill 由脚本生成。
- `scripts/sync-skills.mjs` 拉取上游、写入 `skills/`，再把所有 skill 镜像到 `.agents/skills/`。

生成文件不要手动编辑，包括：

- `sources.json` 中列出的 `skills/<name>/SKILL.md`
- `sources.json` 的 `files` 映射生成的文件
- `.agents/skills/` 下的全部内容

自建 skill 的 `skills/<name>/SKILL.md` 可以直接编辑；改完后运行同步脚本更新镜像。

上游文件是只读输入，不要在本地 fork 或改写上游 skill 正文。生成内容保持英文原文，避免同步时产生额外 diff。

## sources.json

顶层对象以本地 skill 名称为键。每个条目支持：

- `repo`：`owner/repo`，必填。
- `ref`：Git ref，必填。
- `frontmatter`：上游 frontmatter 文件路径；省略时与 `body` 相同。
- `body`：上游正文文件路径，必填。
- `files`：可选，上游文件路径到本地路径的映射；本地路径必须位于 `skills/<name>/` 下。

生成时 `name` 会被强制改为键名，`description` 必须存在。路径必须是上游仓库内的相对路径。

新增上游 skill 时：

1. 在 `sources.json` 增加条目。
2. 运行 `node scripts/sync-skills.mjs`。
3. 在 `THIRD_PARTY_NOTICES.md` 增加来源、许可证与版权信息。
4. 在 `README.md` 的“已收录”表格增加一行。
5. 按“校验”一节运行检查。

## Manifests

以下文件保持 `name: agent-skills`、`version: 0.2.0`，并使用相同的合集级 `description`：

- `plugin.json` —— Agent Plugins manifest，供 Codex 使用。
- `.antigravity-plugin/plugin.json` —— Antigravity manifest。
- `.claude-plugin/plugin.json` —— Claude Code plugin。
- `.agents/plugins/marketplace.json` —— Codex 与 Antigravity marketplace；plugin 源为 `./`。
- `.claude-plugin/marketplace.json` —— Claude Code marketplace；plugin 源为 `./`。

manifest 描述整个合集，不为单个 skill 增加 manifest。不要为不同客户端复制 skill：`skills/` 是唯一的 plugin 源；`.agents/skills/` 仅因为 DSH 不读取 plugin marketplace 而存在。

## 校验

提交前运行：

```bash
node --check scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
jq empty sources.json plugin.json .antigravity-plugin/plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json .agents/plugins/marketplace.json
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
```

`agy` 不一定已安装；安装后运行 `agy plugin validate --strict .`。

## 新增内容

- 上游 skill：走 `sources.json`，不要直接把生成结果提交后再手改。
- 自建 skill：创建 `skills/<name>/SKILL.md`，可附加 `agents/`、`assets/` 等文件；运行同步脚本生成镜像。
- 不要新增与 skill 无关的 component，也不要把同一个 skill 复制到多个客户端目录。

## 同步工作流

`.github/workflows/sync-skills.yml` 在以下情况运行：

- 每天定时运行。
- 手动 `workflow_dispatch`。
- `sources.json` 或 `skills/` 变更推送到 `main` 时。

工作流重新生成文件，并在有变化时直接提交到 `main`，提交路径仅限 `skills` 和 `.agents/skills`；提交信息使用中文。

## License

MIT。自建 skill 按 MIT 分发；上游 skill 的来源与许可证记录在 `THIRD_PARTY_NOTICES.md`。MIT 条款保持英文原文。
