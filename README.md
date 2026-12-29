# Agent Skills

[![Version](https://img.shields.io/badge/version-0.7.0-blue.svg)](plugin.json)
[![Validate Skills](https://github.com/koco-co/skills/actions/workflows/validate-skills.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/validate-skills.yml)
[![CLI CI](https://github.com/koco-co/skills/actions/workflows/cli.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/cli.yml)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

个人维护的 Agent Skills 合集，同时以 Agent Plugin（`agent-skills`）和离线 CLI（`@koco-co/skills`：`sk` / `skill` / `skills`）两种形态分发。CLI 内置全部 17 个受跟踪 Skill 的只读快照，无需联网或克隆仓库即可安装、更新与卸载。

## 收录内容

仓库采用 `skills/<分组或整包>/<skill>/` 两级结构，共 17 个受跟踪 Skill：

| 目录 | 定位 | Skill | 来源 |
| --- | --- | --- | --- |
| `skills/develop/` | 写代码、测代码 | `git-dev-workflow`、`repo-health-check`、`playwright-cli` | 前两个本地维护；`playwright-cli` 上游同步 |
| `skills/docs/` | 内容与文档的处理、呈现 | `markitdown`、`archify`、`kaf-ebook` | `markitdown` 与 `kaf-ebook` 本地维护；`archify` 上游同步 |
| `skills/plan/` | 动手前把想法问清楚 | `grill-me`、`grill-batch` | `grill-me` 本地维护；`grill-batch` 上游同步 |
| `skills/agent/` | 扩展和调度 AI 代理 | `skill-creator`、`gemini-app` | `skill-creator` 上游同步；`gemini-app` 随仓分发第三方 |
| `skills/ui-ux-pro-max-skill/` | 上游整包，保持不动 | `ui-ux-pro-max`、`design`、`design-system`、`ui-styling`、`banner-design`、`brand`、`slides` | 上游整包同步（`nextlevelbuilder/ui-ux-pro-max-skill`） |

- 分组索引与目录说明见 [`skills/README.md`](skills/README.md)。
- `skills/private/` 仅本机使用：目录通过 `skills/private/.gitkeep` 纳入版本控制，其中其他内容全部被 Git 忽略；私有 Skill 不计入 17 个受跟踪 Skill，不进入 CLI 快照、npm 包、`dist` 或 Plugin，但源码方式运行 `--install` 时仍会同步到本机 `~/.agents/skills/`。

### 使用前须知

- **外部 API 与联网**：`ui-ux-pro-max-skill/design` 的部分脚本会读取 `~/.claude/.env` 等文件中的 API Key 并调用第三方生成服务，使用前请先阅读对应 `SKILL.md`。同步、校验、CLI 与 CI 均不会执行任何 Skill 脚本，也不代为安装 Python/Node 等运行依赖。
- **重名冲突**：`design`、`brand`、`slides` 等名称较通用，安装前可用 `sk install --dry-run` 预览。遇到内容不同的同名目录时，CLI 默认拒绝覆盖，需显式传入 `--force`。
- **字体许可**：`ui-styling/canvas-fonts/` 全部 54 个 TTF 均为 SIL OFL 1.1 授权；其中 `IBMPlexSerif` 与 `InstrumentSerif` 在上游目录中未随附独立 `*-OFL.txt`，已通过 TTF 内嵌元数据核实版权并补记于 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)（完整原文见 [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)）。

## 快速安装

### 方式一：离线 CLI（推荐）

需要 Node.js >= 22（支持 macOS、Linux、Windows）。除 `sk update --self` 外完全离线。

```bash
# 免安装直接进入交互界面（TUI）
npx @koco-co/skills

# 或全局安装
npm install -g @koco-co/skills
sk
```

> `@koco-co/skills` 由维护者手动发布到 npm。若当前源尚未发布对应版本，可使用下方插件市场或源码同步方式。

#### 常用命令

三个命令别名 `sk`、`skill`、`skills` 指向同一入口，推荐优先使用 `sk`：

```text
sk                                      进入交互界面（TUI）
sk install   [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    --self [--yes] [--dry-run] [--json]
sk list      [-g] [--group <name>...] [--installed] [--json]
sk help      [command]
sk version

全局选项：-h/--help  -v/--version  --no-color
```

```bash
sk list                                  # 查看内置 Skill 及当前项目安装状态
sk list -g --installed --json            # 全局已安装项（JSON）
sk install --yes                         # 安装全部 Skill 到当前项目 .agents/skills/
sk install --dry-run                     # 仅预览计划，不建目录、不写文件
sk install claude -g --yes --skill kaf-ebook
sk list --group develop                   # 仅查看 develop 分组
sk install --group plan --yes            # 按分组安装（可与 --skill 取并集）
sk uninstall --skill kaf-ebook --yes     # 非交互卸载必须指定 --skill 或 --group
sk update --yes                          # 用内置快照刷新所有有差异的已安装项
sk update --self --yes                   # 升级 CLI 自身
```

#### 作用域与 Agent 目录

默认以**当前工作目录**为根（不向上查找 Git 根）；`-g/--global` 以 `$HOME` 为根。若当前目录等于 `$HOME` 且未带 `-g`，CLI 会提示路径重合。

| agent | 项目目录 | 全局目录 | 读取 `.agents` | `install` 写入 |
| --- | --- | --- | --- | --- |
| `universal` | `.agents/skills/` | `~/.agents/skills/` | 是 | `.agents/skills/` |
| `codex` | `.agents/skills/` | `~/.agents/skills/` | 是 | `.agents/skills/` |
| `cursor` | `.cursor/skills/` | `~/.cursor/skills/` | 是 | `.agents/skills/` |
| `gemini` | `.gemini/skills/` | `~/.gemini/skills/` | 是 | `.agents/skills/` |
| `opencode` | `.opencode/skills/` | `$XDG_CONFIG_HOME/opencode/skills/`（默认 `~/.config/opencode/skills/`） | 是 | `.agents/skills/` |
| `claude` | `.claude/skills/` | `~/.claude/skills/` | 否 | `.agents/skills/` + `.claude/skills/` |

- **安装**：`codex`、`cursor`、`gemini`、`opencode` 均读取 `.agents/skills/`，避免重复写入导致同一 Skill 出现两次；`--yes` 且未指定 agent 时只写 `.agents/skills/`。
- **卸载**：省略 agent 时清理该作用域内全部已安装位置；指定 `claude` 只删 `.claude/skills/`；指定 `codex` 只删 `.agents/skills/`；指定 `cursor` / `gemini` / `opencode` 会删 `.agents/skills/` 并同步清理其对应的历史自有目录。
- **无状态判定**：靠扫描目标目录内的 `SKILL.md` 判断状态（`missing`、`same`、`differs`、`invalid`）。`same` 自动跳过；`differs` 非交互下报错（退出码 `3`），需 `--force` 覆盖；`invalid`（符号链接、普通文件、缺少可解析 `SKILL.md`）连 `--force` 也不会覆盖。
- **更新**：`update` 只刷新 `differs` 项，不联网、不删除快照中已移除的 Skill；`--force` 仅作参数对称保留。`update --self` 不能与 agent、`--skill`、`-g` 同用，通过 `npx` 运行或无法识别安装方式时只打印升级命令。
- **可靠性与退出码**：写入前先完成预检，通过临时目录与旧目录备份原子替换；瞬时文件错误最多重试 3 次，中断时清理临时文件并恢复备份。退出码：`0` 成功/无变更、`1` 失败、`2` 参数错误、`3` 冲突、`130` 用户中断。
- **输出约定**：`--json` 时 stdout 仅输出单个 JSON 对象，诊断信息走 stderr；写命令在非交互或 `--json` 下必须带 `--yes` 或 `--dry-run`。

#### 命令名冲突排查

`skill`（Linux procps `/usr/bin/skill`）、`skills`（npm 同名包）和 `sk`（skim）可能与本机已有命令重名。推荐优先使用 `sk`，遇到冲突时可排查：

```bash
type -a sk skill skills
npm config get prefix
echo "$PATH"
```

- 全局安装若报 `EEXIST`，**不要使用 `--force` 覆盖系统或其他工具的命令**；可调整 `PATH` 顺序、换用独立 npm prefix，或直接运行 `npx @koco-co/skills`。
- Windows 下若 PowerShell 执行策略阻止 `.ps1` shim，可在 `cmd` 中通过 `where sk` 获取完整路径调用。

### 方式二：Claude Code 插件市场

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

`.claude-plugin/plugin.json` 通过 `skills` 数组声明四个公开分组与整包目录，安装后自动发现全部 17 个受跟踪 Skill；本机 `private/` 不在此列。

### 方式三：根 `plugin.json`（Agent Plugins 规范）

仅识别扁平 `skills/<name>/SKILL.md` 的客户端请直接安装自动构建的 [`dist`](https://github.com/koco-co/skills/tree/dist) 分支。`main` 分支保留两级源码目录；相关文件经人工审查合并后，CI 自动重建并发布 `dist`。

### 方式四：源码本机同步

```bash
git clone https://github.com/koco-co/skills.git
cd skills
node scripts/sync-skills.mjs --install          # 离线展平复制到 ~/.agents/skills/
node scripts/sync-skills.mjs --install --force  # 覆盖同名差异目录（原目录先备份）
node scripts/sync-skills.mjs --sync --install   # 先联网同步上游，再安装
```

`--install` 只写入 `~/.agents/skills/`，不会修改 `~/.claude/` 或 `~/.gemini/`；它会同步本机 `skills/private/` 中有效的私有 Skill，而快照、打包与扁平产物始终排除整个 `private/` 内容。同名目标按内容处理：

- 内容完全相同：跳过。
- 内容不同：默认在修改任何目标前退出并列出冲突，已有内容保持不动；确认覆盖后才使用 `--force`（例如 `--install --force`）。脚本会先把原目标移入 `~/.agents/skill-backups/<名称>-<时间>` 再替换，备份不会自动清理，可手动恢复或删除。
- 不同名的外部 Skill：无论是否使用 `--force` 都不会被删除或修改。
- `--force` 必须与 `--install` 同用；单独传入 `--force` 会被参数校验拒绝。

## 交互界面（TUI）

在 TTY 中直接运行 `sk` 进入全屏交互界面，提供安装、卸载、更新、查看已安装、帮助与版本：

- 通用键位：`↑`/`↓`（或 `k`/`j`）移动、`Space` 勾选、`a` 全选、`n` 清空、`/` 过滤（`Esc` 退出过滤）、`Enter` 确认/下一步（预览页按 `y` 确认、`v` 切换简略/详细）、`q`/`Esc` 返回、`Ctrl+C` 退出（退出码 `130`）。
- 非 TTY 无参数运行 `sk` 会输出帮助并以退出码 `2` 结束；窄于 60 列自动隐藏 ASCII Banner 并截断描述；支持 `--no-color` 与 `NO_COLOR`。

## 本地开发与维护

```bash
npm ci
npm run typecheck
npm test                                       # 构建 CLI、生成快照并运行单测/集成/PTY 测试
node scripts/validate-repo.mjs                 # 校验两级目录、frontmatter 与清单一致性
node scripts/sync-skills.mjs --check           # 校验锁定提交与已提交镜像一致（联网）
node scripts/sync-skills.mjs --assets --check  # 校验 CLI 快照与已跟踪源一致
node scripts/build-flat.mjs --out /tmp/agent-skills-flat
node scripts/validate-flat.mjs /tmp/agent-skills-flat
node scripts/smoke-cli.mjs                     # npm pack 后验证 tarball 与临时环境冒烟
```

- 上游条目登记在 `sources.json`，`ref` 必须是已审查的完整 40 位小写 commit SHA。CI 仅通过 `.github/workflows/validate-skills.yml` 校验锁定提交与镜像一致，不修改仓库、不自动推送 `main`，也不会从可变分支拉取内容；`publish-flat.yml` 只根据已审查合并到 `main` 的内容发布 `dist`。
- 更新上游锁定时，先比较旧、新 SHA 的差异并审查代码、许可证与来源说明，再修改 `sources.json` 的 `ref`，运行 `node scripts/sync-skills.mjs` 拉取并审查 `skills/`、`THIRD_PARTY_NOTICES.md` 与 `LICENSES/` 的差异，最后运行 `node scripts/sync-skills.mjs --check`、`node scripts/validate-repo.mjs` 与 `npm test`，通过 PR 审查后合并。示例：`git ls-remote https://github.com/<owner>/<repo>.git refs/heads/main` 获取候选 SHA；上游同步目录请勿手动修改。
- CLI 快照（`cli/assets/`）和编译产物（`cli/dist/`）均由脚本生成且不提交 Git；发布新版 npm 包前需先提交 `skills/` 变更并提升版本号。
- `build-flat --out` 只允许写入仓库外目录，并且总是以完整产物替换目标，不会向已有目录增量合并或清理其中的额外文件。不存在的路径、空目录，或能通过结构标记识别为本工具旧产物的目录会直接重建；已有非空但无法识别的目录默认拒绝覆盖，确认其中没有需要保留的内容后才可加 `--force`。
- `--force` 可能替换整个目标路径（包括其中的额外文件），并可能造成数据丢失，执行前请自行备份。无论是否加 `--force`，脚本都先在目标同级的临时目录写完产物，再换入目标；写入失败会保留或恢复原目标并清理临时文件，成功后旧目标不会作为备份保留。
- `build-flat` 不自动执行产物校验，生成后需运行 `node scripts/validate-flat.mjs <输出目录>`；`publish-flat` 工作流会在发布前执行该校验。
- 完整维护约定见 [`AGENTS.md`](AGENTS.md)。

## 许可证

本项目采用 [MIT License](LICENSE)。第三方 Skill 的来源、版权与许可证见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)，许可证原文保存在 [`LICENSES/`](LICENSES)，上游自带许可文件随镜像原样保留。npm tarball 与 `dist` 分支均包含 `LICENSE`、`LICENSES/` 与 `THIRD_PARTY_NOTICES.md`。
