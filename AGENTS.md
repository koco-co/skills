# AGENTS.md

## 仓库定位

本仓库是由个人维护的 Agent Skills 合集，以单一 Agent Plugin 的形式分发，同时提供离线 CLI。Plugin 名为 `agent-skills`；npm 包 `@koco-co/skills` 提供 `sk`、`skill`、`skills` 三个命令，内置全部 17 个 Skill 的只读快照，无需联网即可安装、更新与卸载。

Skill 来源分为三类：

- **本地自建**：直接维护在 `skills/<group>/<name>/`，无需登记到 `sources.json`：
  - `develop/`：`git-dev-workflow`、`repo-health-check`
  - `docs/`：`markitdown`、`kaf-ebook`
  - `plan/`：`grill-me`
- **随仓分发第三方**：`gemini-app`（`skills/agent/gemini-app/`），由外部归档解压收录，直接维护；来源与许可证见 `THIRD_PARTY_NOTICES.md`。
- **上游同步**：在 `sources.json` 中登记来源，由 `scripts/sync-skills.mjs` 生成：
  - 单 Skill：`archify`（`docs`）、`grill-batch`（`plan`）、`playwright-cli`（`develop`）、`skill-creator`（`agent`）
  - 整包：`ui-ux-pro-max-skill`，生成 `skills/ui-ux-pro-max-skill/` 下的 `ui-ux-pro-max`、`design`、`design-system`、`ui-styling`、`banner-design`、`brand`、`slides`

`skills/private/` 仅本机使用：目录通过 `skills/private/.gitkeep` 纳入版本控制，其他内容全部被 `.gitignore` 忽略。私有 Skill 不跟踪、不入库、不计入 17 个受跟踪 Skill，也不进入 CLI 快照、npm 包、`dist` 或 Claude Plugin；`--install` 仍会把它们复制到 `~/.agents/skills/`。禁止用 `git add -f` 将私有 Skill 纳入版本控制。

## 目录与事实来源

`skills/` 下最多两级，`SKILL.md` 是所有 Skill 的唯一正式来源：

```text
skills/
  develop/                写代码、测代码
  docs/                   内容与文档的处理、呈现
  plan/                   动手前把想法问清楚
  agent/                  扩展和调度 AI 代理
  private/                仅本机使用，目录仅跟踪 .gitkeep
  ui-ux-pro-max-skill/    上游整包，子目录才是 Skill
```

- 公开分组固定为 `develop`、`docs`、`plan`、`agent`；`private` 是保留的本机分组；其他整包目录只能来自 `sources.json` 登记的整包条目。仓库校验拒绝上述以外的顶层目录。
- 分组目录本身不是 Skill，不能含 `SKILL.md`；上游整包目录同理。`skills/private/` 除子 Skill 目录外仅允许占位文件 `.gitkeep`，其他分组不允许放置占位文件。
- `skills/` 根目录允许保留索引文件 `skills/README.md`（仅作仓库浏览，不进入 CLI 快照或 `dist` 扁平产物），其余非目录文件会被校验拒绝。
- 单 Skill 路径为 `skills/<group>/<name>/SKILL.md`；整包内每个 Skill 为 `skills/<bundle>/<name>/SKILL.md`。
- Skill 名称全局唯一，`SKILL.md` frontmatter 的 `name` 与目录名一致（上游同步时自动归一为目录名）。
- 全新克隆应恰有 17 个受跟踪 Skill 与 `skills/private/.gitkeep`；本机额外私有 Skill 仅存在于 `skills/private/` 中并被 `.gitignore` 忽略。

以下生成内容不应手动编辑：

- `sources.json` 中登记的 `skills/<name>/`（单 Skill）或 `skills/<bundle>/`（整包）整个目录，包括 `SKILL.md` 与全部附属文件。
- `cli/dist/`、`cli/assets/snapshot.json`、`cli/assets/skills/`。

本地自建 Skill 与随仓分发的 `gemini-app` 的 `SKILL.md` 可以直接编辑。上游文件应视为只读输入，请勿在本地改写上游 Skill 正文；生成内容保留英文原文，以减少同步时的额外差异。

## sources.json

顶层对象以生成目录名为键。整包条目生成到 `skills/<key>/`；单 Skill 条目生成到 `skills/<group>/<key>/`。每个条目仅支持以下字段：

- `repo`：`owner/repo`，必填。
- `ref`：Git ref，必填。
- `path`：上游目录在仓库内的相对路径，必填。单 Skill 时该目录必须直接含 `SKILL.md`；整包时该目录下至少有一个直接子目录含 `SKILL.md`。
- `group`：仅单 Skill 支持，必填；只能取公开分组 `develop`、`docs`、`plan`、`agent`。`private` 仅供本机使用，写入 `sources.json` 会被拒绝。整包条目禁止写 `group`，整包键名也不得使用公开分组或 `private` 等保留分组名；未知字段、非法分组名、`path` 与条目形态不匹配都会在校验阶段报错。

同步语义：

- 先下载并校验全部条目，再写入磁盘；任一失败不留下半成品。
- 整目录镜像上游内容，忽略 `.DS_Store`、`Thumbs.db`、`desktop.ini`、`__MACOSX` 等系统元数据；拒绝符号链接。
- 生成时仅将 `SKILL.md` frontmatter 的 `name` 统一为目录名，其余内容、frontmatter 与可执行位保持上游原样（普通文件权限归一为 0644，可执行文件为 0755）；上游 `SKILL.md` 的 `name`、`description` 必须存在。
- 整包内各 Skill 名称必须互不冲突，且不得与其它条目重名；整包目录整体删除重建，单 Skill 只写自身。
- 旧版 `frontmatter`、`body`、`files` 字段不再支持。

## CLI 与快照

- CLI 源码位于 `cli/src/`（TypeScript，ESM，Node.js >= 22），构建产物为 `cli/dist/`；不要手改构建产物或快照。
- `npm run build` 编译并确保 `cli/dist/cli.js` 可执行，`npm run typecheck` 类型检查；`npm test` 会先构建 CLI、由已跟踪的 `skills/` 生成快照，再运行 `cli/test/**/*.test.mjs`（含单元、集成与伪终端测试）。
- `node scripts/sync-skills.mjs --assets` 从 **Git 已跟踪** 的 `skills/` 生成 `cli/assets/skills/` 与 `cli/assets/snapshot.json`；它要求 `skills/private/.gitkeep` 已被 Git 跟踪，跳过该占位文件与 `skills/README.md`，并拒绝 `private/` 下其他受跟踪文件。`--assets --check` 校验快照与源一致。`cli/assets/` 不进入 Git，`prepack` 会自动重新生成并校验。
- 发布前必须提交全部 `skills/` 变更并清理工作区，确保快照的 `commit` 字段对应已提交状态、可追溯。修改 Skill 后如影响已发布 CLI，需提升 `package.json` 的 CLI 版本并同步 `cli/src/version.ts` 中的兜底版本。
- 命令：`sk install|uninstall|update [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]`、`sk update --self [--yes] [--dry-run] [--json]`、`sk list [-g] [--group <name>...] [--installed] [--json]`、`sk help [command]`、`sk version`；全局选项 `-h/--help`、`-v/--version`、`--no-color`。`--json` 可与任一命令组合；推荐使用 `sk`，三个 bin 别名指向同一入口。
- 作用域：默认以当前工作目录为根（不向上查找 Git 根），`-g/--global` 以 `$HOME` 为根。agent 作为位置参数传入：`universal` 始终写 `.agents/skills/`；`codex`、`cursor`、`gemini`、`opencode` 在 `install` 时只写 `.agents/skills/`，它们的自有目录用于检测、列出与卸载历史安装；`uninstall` 指定 `cursor` / `gemini` / `opencode` 时会删 `.agents/skills/` 并同步清理对应历史自有目录（并给出警告）；`claude` 安装时写 `.agents/skills/` 与 `.claude/skills/`，卸载时只删 `.claude/skills/`；`opencode` 全局目录遵循 `XDG_CONFIG_HOME`。`--yes` 且未指定 agent 时只写 `.agents/skills/`。
- 安全约定：写操作在非交互/`--json` 下必须带 `--yes` 或 `--dry-run`，非 TTY 缺参报错而不是挂起；`--dry-run` 不得创建目录或写入任何文件；同名且内容不同的目录非交互下报错，必须 `--force` 才覆盖；符号链接、普通文件或缺少可解析 `SKILL.md` 的 `invalid` 状态连 `--force` 也不覆盖；非交互卸载必须带 `--skill`。安装采用临时目录 + 备份回滚，瞬时文件错误重试最多 3 次，单项失败不影响其它项；Ctrl+C/SIGTERM 清理临时目录并恢复原状；不跟随符号链接。
- `--self` 不能与 agent、`--skill`、`-g` 同用，按当前安装方式升级 CLI；经 `npx` 运行或无法判断时只打印升级命令。`update` 只刷新 `differs` 项，快照中已移除的 Skill 不自动删除。
- 退出码：`0` 成功或无事可做，`1` 执行失败（含部分失败），`2` 参数或用法错误，`3` 存在未处理的冲突，`130` 被中断。`--json` 时 stdout 只输出一个 JSON 对象（含 `--dry-run`），诊断信息走 stderr，不混入日志或 TUI 控制字符。
- 无参数且处于 TTY 时进入 TUI；非 TTY 且无参数时打印帮助并以退出码 `2` 结束；`--json` 不进入 TUI。`--no-color` 与 `NO_COLOR` 生效；窄于 60 列隐藏 banner、截断描述，中文按双列宽度计算。

## 本机安装约定

- 新增 Skill 或修改插件后，默认运行 `node scripts/sync-skills.mjs --install`：将本地 `skills/` 下全部含 `SKILL.md` 的目录（含本机被忽略的私有 Skill）展平复制同步到 `~/.agents/skills/<name>/`，不删除其中的外部 Skill；验收时对残留旧副本只列出、不删除。
- **除非用户主动要求，不要修改 `~/.gemini/` 或 `~/.claude/` 目录中的内容。**
- `--install` 默认不联网拉取上游；如需同时同步上游再安装，使用 `node scripts/sync-skills.mjs --sync --install`。CI、测试与默认 `--check` 不触碰 `$HOME`，冒烟测试一律使用临时 HOME/USERPROFILE 与临时目录。
- CLI 指定 `claude` 或 `-g` 时只在用户明确执行时写入对应 agent 目录；根目录 `AGENTS.md` 的安装约定不授权改动 `~/.claude`、`~/.gemini`。

## Manifest 与版本

以下文件应保持 Plugin 名称 `agent-skills`；Plugin manifest 的 `version` 统一为 `0.7.0`，Plugin 的 `description` 使用同一段合集级文案，`keywords` 同时包含 Skill 名与 CLI 入口词 `skills`、`cli`：

- `plugin.json`：Agent Plugins manifest。
- `.claude-plugin/plugin.json`：Claude Code Plugin；`skills` 数组列出四个公开分组与整包目录：`./skills/develop`、`./skills/docs`、`./skills/plan`、`./skills/agent`、`./skills/ui-ux-pro-max-skill`；不得包含 `./skills/private`。
- `.claude-plugin/marketplace.json`：Claude Code Marketplace；Plugin 源为 `./`，其 plugin 条目描述与合集级文案保持一致。

根 `plugin.json` 按 Agent Plugins 规范读取扁平 `skills/<name>/SKILL.md`，不识别仓库内的两级分组。该产物由 `scripts/build-flat.mjs --out <仓库外目录>` 生成，`scripts/validate-flat.mjs` 校验；`publish-flat.yml` 发布到 `dist` 分支，**不得提交进 `main`**。Manifest 描述整个合集，不为单个 Skill 单独添加 Manifest；请勿为不同客户端复制 Skill：`skills/` 是仓库内唯一的 Skill 源。

CLI 的 npm 版本独立于 Plugin 版本，当前为 `0.3.0`；不执行 `npm publish`，除非用户明确要求。

## 校验

提交前请运行：

```bash
node --check scripts/sync-skills.mjs
node --check scripts/validate-repo.mjs
node --check scripts/build-flat.mjs
node --check scripts/validate-flat.mjs
node --check scripts/smoke-cli.mjs
node scripts/validate-repo.mjs
node scripts/sync-skills.mjs --check
node scripts/sync-skills.mjs --assets
node scripts/sync-skills.mjs --assets --check
node scripts/build-flat.mjs --out /tmp/agent-skills-flat
node scripts/validate-flat.mjs /tmp/agent-skills-flat
jq empty sources.json plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
npm ci
npm run typecheck
npm test
node scripts/smoke-cli.mjs
```

- `--assets --check` 之前必须先运行 `--assets`、`npm test` 或 `npm pack`（prepack 会生成快照）；CI 中按顺序执行。
- 快照与打包冒烟须在临时目录与临时 `HOME`/`USERPROFILE` 中执行，不能用真实 `$HOME` 做写入测试。
- 若已安装 `agy`，请额外运行 `agy plugin validate .`，并记录实际输出。当前 `agy 1.5.26` 实测：`agy plugin validate --strict .` 报 1 个 warning（`AGENTS.md: never loaded: plugins load rules only from rules/. Move it to rules/AGENTS.md`）并以退出码 1 结束；`agy plugin validate .` 通过。根 `AGENTS.md` 是本仓库的编码代理说明，不改为 `rules/AGENTS.md`；不要为消除告警改写上游正文。

## 新增内容

- 上游单 Skill：在 `sources.json` 增加带 `group`（只能取公开分组 `develop`、`docs`、`plan`、`agent`）的条目 → 运行 `node scripts/sync-skills.mjs` → 在 `THIRD_PARTY_NOTICES.md`（必要时 `LICENSES/`）补充来源、许可证与版权信息 → 更新本文件与 README 的收录列表、各 Manifest 的 `keywords` → 按「校验」检查 → `--install` 同步到 `~/.agents/skills/`。
- 上游整包：在 `sources.json` 增加不带 `group` 的整包条目 → 同步并核对全部文件 → 逐一审计包内许可证、第三方字体、署名与元数据，更新 `THIRD_PARTY_NOTICES.md`、`LICENSES/` 与 README 安全提示 → 更新 Manifest 的 `skills` 数组、keywords、AGENTS/README → 校验与安装。
- 自建 Skill：要随仓库分发的创建 `skills/<公开分组>/<name>/SKILL.md`，可附加 `agents/`、`assets/` 等文件；不得新建未知分组或第三级目录；完成后更新收录列表、校验并运行 `node scripts/sync-skills.mjs --install`。仅本机使用的放到 `skills/private/<name>/`，确认被 Git 忽略且未跟踪，绝不 `git add -f` 或提交。
- 请勿添加与 Skill 无关的组件，也请勿将同一个 Skill 复制到多个客户端目录。

## 同步与发布工作流

- `.github/workflows/sync-skills.yml` 在每日定时、手动触发、以及 `sources.json`、`skills/`、`scripts/`、Manifest 或相关工作流变更推送到 `main` 时运行。先执行只读校验，再重新生成上游文件；有变更时仅提交 `skills/`（提交信息为中文且列出变更），并汇总到 job summary；随后调用 `publish-flat.yml` 重新发布 `dist` 分支。
- `.github/workflows/publish-flat.yml` 在 Skill、根 Manifest、License/README 或扁平构建脚本变更时构建扁平产物，校验后强制推送到 `dist` 分支（提交信息含 `main@<sha>`）；也可手动或由同步工作流调用。
- `.github/workflows/cli.yml` 在 `cli/**`、`skills/**`、`scripts/**`、`package.json`/`package-lock.json`、License/README 及自身变更时运行：Node 22 × Linux/macOS/Windows 矩阵执行 `npm ci`、`typecheck`、`npm test`、构建、快照生成与校验，再运行 `scripts/smoke-cli.mjs` 完成 `npm pack`、tarball 清单校验与临时目录/HOME 安装冒烟（`version` 步骤验证 `sk`/`skill`/`skills` 三个别名，其余步骤用 `sk` 调用完成 `list`、项目内 `install --yes`、`uninstall`、`update`、`--dry-run`、`--json`、冲突与 `--force`、全局安装）；TUI 交互由 `npm test` 中的伪终端测试覆盖（Linux/macOS，Windows 或无 `python3` 时跳过 PTY 用例，状态机测试仍运行）。tarball 校验要求包含许可证/声明/README 且不含本机私有 Skill、`.env`、缓存。
- CI 不发布 npm 包；npm 发布由维护者在本机显式执行。

## License

本项目采用 MIT License。自建 Skill 按 MIT 分发；上游 Skill 的来源与许可证记录在 `THIRD_PARTY_NOTICES.md`，完整许可证原文保存在 `LICENSES/`；上游 Skill 目录内自带的许可证文件随镜像保留。许可证条款保留英文原文。`ui-ux-pro-max-skill` 整包包含第三方字体与外部工具调用代码，其许可与安全说明见 `THIRD_PARTY_NOTICES.md` 与 README。
