# AGENTS.md

## 仓库定位

一个单 skill 的 agent plugin。唯一的 skill 是 `grill-me`，由 `mattpocock/skills` 生成，分发到 Claude Code、Codex、Antigravity 和 DeepSeek Harness。

## 单一事实来源

- `skills/grill-me/SKILL.md` 是 plugin 的正式 skill。
- `.agents/skills/grill-me/SKILL.md` 是供 DSH 使用的逐字节镜像。
- 两者均为生成文件，不要手动编辑；运行 `node scripts/sync-skill.mjs`。
- `scripts/sync-skill.mjs` 将上游 `grill-me` 的 frontmatter 与上游 `grilling` 的正文合并，并强制 `name: grill-me`。

上游文件是只读输入，不要在本地 fork 或改写 skill 正文。生成内容保持英文原文，避免同步时产生额外 diff。

## Manifests

以下文件保持 `name: grill-me`、`version: 0.1.0`，并使用相同的 `description`：

- `plugin.json` —— Agent Plugins manifest，供 Codex 使用。
- `.antigravity-plugin/plugin.json` —— Antigravity manifest。
- `.claude-plugin/plugin.json` —— Claude Code plugin。
- `.agents/plugins/marketplace.json` —— Codex 与 Antigravity marketplace；plugin 源为 `./`。
- `.claude-plugin/marketplace.json` —— Claude Code marketplace；plugin 源为 `./`。

`description` 使用中文，专业术语保留英文。不要为不同客户端复制 skill：`skills/` 是唯一的 plugin 源；`.agents/skills/` 仅因为 DSH 不读取 plugin marketplace 而存在。

## 校验

提交前运行：

```bash
node --check scripts/sync-skill.mjs
node scripts/sync-skill.mjs --check
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
```

同时解析所有 JSON 文件，例如：

```bash
jq empty plugin.json .antigravity-plugin/plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json .agents/plugins/marketplace.json
```

`agy` 不一定已安装；安装后运行 `agy plugin validate --strict .`。

## 新增内容

本仓库有意只包含一个 skill。没有明确要求时，不要新增 skill 或 component。若后续确实要新增，保持 `skills/` 下只有一个正式来源，只添加各平台的 manifest，不要复制 skill。

## 同步工作流

`.github/workflows/sync-skill.yml` 每天运行，也支持 `workflow_dispatch`。它重新生成文件，并在上游内容变化时直接提交到 `main`。工作流的提交路径仅限 `skills` 和 `.agents/skills`；提交信息使用中文。

## License

MIT。保留 `LICENSE` 和 `THIRD_PARTY_NOTICES.md` 中的上游署名；MIT 条款保持英文原文。
