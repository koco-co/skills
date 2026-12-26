# AGENTS.md

## 仓库定位

本仓库是由个人维护的 Agent Skills 合集，以单一 Agent Plugin 的形式分发。Plugin 名为 `agent-skills`，可包含多个 Skill；当前收录本地自建的 `grill-me`、`git-dev-workflow`、`repo-health-check`、`kaf-ebook`，随仓分发的第三方 `gemini-app`，以及上游同步的 `grill-batch`、`playwright-cli`、`skill-creator`。

Skill 来源分为两类：

- **上游同步**：在 `sources.json` 中登记来源，由 `scripts/sync-skills.mjs` 生成。
- **本地自建**：直接维护在 `skills/<name>/`，无需登记到 `sources.json`。

## 目录与事实来源

- `skills/<name>/SKILL.md` 是所有 Skill 的唯一正式来源。
- `sources.json` 是上游 Skill 的登记表；登记在其中的 Skill 由脚本生成。
- `scripts/sync-skills.mjs` 负责拉取上游并写入 `skills/`；传入 `--install` 时可离线将本地 `skills/` 复制同步到 `~/.agents/skills/`（不删除 `~/.agents/skills/` 中的外部 Skill）。

以下生成内容不应手动编辑：

- `sources.json` 中列出的 `skills/<name>/` 整个目录（含 `SKILL.md` 与全部附属文件）

自建 Skill 的 `skills/<name>/SKILL.md` 可以直接编辑。

上游文件应视为只读输入，请勿在本地改写上游 Skill 正文。生成内容保留英文原文，以减少同步时产生的额外差异。

## 本机安装约定

- 新增 Skill 或修改插件后，默认运行 `node scripts/sync-skills.mjs --install` 将本地 `skills/` 下全部含 `SKILL.md` 的目录（含本地私有 Skill）复制同步到 `~/.agents/skills/`。
- **除非用户主动要求，不要修改 `~/.gemini/` 或 `~/.claude/` 目录中的内容。**
- `--install` 默认不联网拉取上游；如需同时同步上游再安装，使用 `node scripts/sync-skills.mjs --sync --install`。CI 与默认 `--check` 不触碰 `$HOME`。

## sources.json

顶层对象以本地 Skill 名称为键。每个条目仅支持以下字段：

- `repo`：`owner/repo`，必填。
- `ref`：Git ref，必填。
- `path`：上游 Skill 目录在仓库内的相对路径，必填；该目录必须包含 `SKILL.md`。

同步时会整目录镜像上游内容，并忽略 `.DS_Store`、`Thumbs.db`、`desktop.ini` 与 `__MACOSX` 等系统元数据。生成时仅将 `SKILL.md` frontmatter 的 `name` 统一为键名，其余内容与可执行位保持上游原样（普通文件权限归一为 0644，可执行文件为 0755）；上游 `SKILL.md` 的 `name` 与 `description` 必须存在。旧版 `frontmatter`、`body`、`files` 字段不再支持。

新增上游 Skill 的流程：

1. 在 `sources.json` 中增加条目。
2. 运行 `node scripts/sync-skills.mjs`。
3. 在 `THIRD_PARTY_NOTICES.md` 中补充来源、许可证与版权信息。
4. 更新本文件顶部「仓库定位」中的收录列表，以及各 Plugin Manifest 的 `keywords`。
5. 按「校验」一节的说明运行检查，并按「本机安装约定」同步到 `~/.agents/skills/`。

## Manifest 约定

以下文件应保持 Plugin 名称 `agent-skills`；Plugin manifest 的 `version` 统一为 `0.5.0`，Plugin 的 `description` 使用同一段合集级文案：

- `plugin.json`：Agent Plugins manifest。
- `.claude-plugin/plugin.json`：Claude Code Plugin。
- `.claude-plugin/marketplace.json`：Claude Code Marketplace；Plugin 源为 `./`。

Manifest 描述整个合集，不为单个 Skill 单独添加 Manifest。请勿为不同客户端复制 Skill：`skills/` 是仓库内唯一的 Skill 源。

## 校验

提交前请运行：

```bash
node --check scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check
jq empty sources.json plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
```

若已安装 `agy`，请额外运行 `agy plugin validate .`（`--strict` 模式会因根目录 `AGENTS.md` 以及上游 `skills/skill-creator/SKILL.md` 超过 24KB 而产生已知预期告警）。

## 新增内容

- 上游 Skill：通过 `sources.json` 登记，请勿直接修改生成结果。
- 自建 Skill：创建 `skills/<name>/SKILL.md`，可附加 `agents/`、`assets/` 等文件；完成后运行 `node scripts/sync-skills.mjs --install` 同步到 `~/.agents/skills/`。
- 请勿添加与 Skill 无关的组件，也请勿将同一个 Skill 复制到多个客户端目录。

## 同步工作流

`.github/workflows/sync-skills.yml` 在以下情况运行：

- 每天定时运行。
- 手动触发 `workflow_dispatch`。
- `sources.json` 或 `skills/` 的变更推送到 `main` 时。

工作流会重新生成文件，并在有变更时直接提交到 `main`。提交范围仅限 `skills`，提交信息使用中文。

## License

本项目采用 MIT License。自建 Skill 按 MIT 分发；上游 Skill 的来源与许可证记录在 `THIRD_PARTY_NOTICES.md`，完整许可证原文保存在 `LICENSES/`。许可证条款保留英文原文。
