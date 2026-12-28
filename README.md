# Agent Skills

[![Version](https://img.shields.io/badge/version-0.6.0-blue.svg)](plugin.json)
[![Sync Workflow](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml)
[![CLI CI](https://github.com/koco-co/skills/actions/workflows/cli.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/cli.yml)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

由个人维护的 Agent Skills 合集，以单一 Agent Plugin `agent-skills` 分发，同时提供离线 CLI：npm 包 [`@koco-co/skills`](package.json) 注册 `sk`、`skill`、`skills` 三个命令，内置全部 15 个 Skill 的只读快照，装好即用，无需联网或克隆仓库。

## 收录内容

`skills/` 采用两级目录：分组目录下放 Skill，上游整包目录下放它包含的 Skill。当前受跟踪的 Skill 共 15 个：

| 分组 / 整包 | Skill | 来源 |
| --- | --- | --- |
| `skills/private/` | `gemini-app`、`kaf-ebook` | 本地维护（`gemini-app` 为随仓分发第三方，来源见 `THIRD_PARTY_NOTICES.md`） |
| `skills/develop/` | `git-dev-workflow`、`repo-health-check`、`playwright-cli`、`skill-creator` | 前两个本地维护；后两个上游同步 |
| `skills/other/` | `grill-me`、`grill-batch` | `grill-me` 本地维护；`grill-batch` 上游同步 |
| `skills/ui-ux-pro-max-skill/` | `ui-ux-pro-max`、`design`、`design-system`、`ui-styling`、`banner-design`、`brand`、`slides` | 上游整包同步（`nextlevelbuilder/ui-ux-pro-max-skill`） |

- `private/` 仅表示偏个人用途或随仓分发的来源分类，**不代表不公开**。
- 本机可能有未入库的私有 Skill `skills/private/jav-code-info/`（被 `.gitignore` 忽略，不进入克隆与 npm 包）；`--install` 会把它一并同步到 `~/.agents/skills/`。
- `skills/ui-ux-pro-max-skill/` 是上游整包，包含 295 个文件、11 MB 内容（含字体、数据、脚本、模板与测试）。它来自上游镜像，请勿手动修改；更新与许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 和 [`LICENSES/`](LICENSES)。

### 收录说明与安全提示

- `ui-ux-pro-max-skill/design` 的部分脚本会读取 `~/.claude/.env` 等文件中的 API Key，并调用第三方生成服务（如 Gemini、Atlas Cloud、MuAPI、MartLLM）。**使用前请先阅读对应 `SKILL.md`，不要在不了解脚本行为的环境中执行；本仓库的同步、校验、CLI 与 CI 从不执行这些脚本。**
- 整包中的若干 Skill 依赖 Python 3 或 Node.js，部分功能需要联网或第三方 API Key。CLI 只复制文件，**不执行任何 Skill 脚本，也不安装任何依赖**。
- `design`、`brand`、`slides` 等名称较通用，容易与已有 Skill 重名；用 `sk install --dry-run` 先预览，遇到内容不同的同名目录时 CLI 会拒绝覆盖，除非显式传入 `--force`。
- 字体许可：整包内 54 个 TTF 中，48 个有随附的 OFL 声明，缺失项（`IBMPlexSerif`、`InstrumentSerif` 相关 6 个文件）已在 `THIRD_PARTY_NOTICES.md` 列明；详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

## 安装与使用

### 方式一：Claude Code 插件市场

在 Claude Code 中执行：

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

`.claude-plugin/plugin.json` 的 `skills` 数组直接声明四个分组/整包目录，Claude Code 会逐个扫描这四个目录及其直接子目录，共发现 15 个 Skill。已实测全新克隆安装后能发现全部 15 个。

### 方式二：离线 CLI（推荐）

要求：Node.js >= 22，支持 macOS、Linux、Windows。除 `sk update --self` 通过 npm 升级 CLI 外，CLI 运行时不联网、不依赖仓库克隆，也不安装 Skill 自身依赖。

```bash
# 交互式终端界面（TUI）
npx @koco-co/skills
sk

# 或全局安装
npm install -g @koco-co/skills
sk version
```

> `@koco-co/skills` 由维护者按版本手动发布，本仓库 CI 不执行 `npm publish`。若当前 npm 源尚未提供该版本，可按「本地开发与打包」从源码生成 tarball 后安装，或使用方式三。

三个命令别名指向同一入口，推荐使用 `sk`（Windows 上可用 `skills` 或 `sk`）。所有命令都支持 `--json`（stdout 只输出单个 JSON 对象，诊断信息走 stderr）；写命令在非交互模式下必须带 `--yes` 或 `--dry-run`，在 TTY 中不带参数则进入 TUI。

```text
sk                                      进入交互界面
sk install   [agent...] [-g] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk uninstall [agent...] [-g] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    [agent...] [-g] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    --self [--yes] [--dry-run] [--json]
sk list      [-g] [--installed] [--json]
sk help      [command]
sk version
全局选项：-h/--help  -v/--version  --no-color
```

常用示例：

```bash
sk list                                  # 查看内置 Skill 及当前项目安装状态
sk list -g --installed --json            # 全局已安装项，JSON 输出
sk install --yes                         # 安装全部 Skill 到当前项目 .agents/skills/
sk install --dry-run                     # 只打印计划，不建目录、不写文件
sk install claude -g --yes --skill kaf-ebook
sk install --skill design --skill brand --yes
sk uninstall --skill kaf-ebook --yes     # 非交互卸载必须指定 --skill
sk update --yes                          # 刷新所有与快照不一致的已安装项
sk update --self --yes                   # 升级 CLI 自身
```

#### 作用域与目标目录

默认以**当前工作目录**为根（不向上寻找 Git 根）；`-g/--global` 以 `$HOME` 为根。当前目录等于 `$HOME` 且未带 `-g` 时，CLI 会提示项目级与全局级路径相同并要求确认。

| agent | 项目目录 | 全局目录 | 读取 `.agents` | 实际写入 |
| --- | --- | --- | --- | --- |
| `universal` | `.agents/skills/` | `~/.agents/skills/` | 是 | 始终写入 |
| `codex` | 同上 | 同上 | 是 | 仅 `.agents` |
| `cursor` | `.cursor/skills/` | `~/.cursor/skills/` | 是 | 仅 `.agents` |
| `gemini` | `.gemini/skills/` | `~/.gemini/skills/` | 是 | 仅 `.agents` |
| `opencode` | `.opencode/skills/` | `~/.config/opencode/skills/`（遵循 `XDG_CONFIG_HOME`） | 是 | 仅 `.agents` |
| `claude` | `.claude/skills/` | `~/.claude/skills/` | 否 | `.agents` + `.claude` |

- `codex`、`cursor`、`gemini`、`opencode` 读取 `.agents/skills/`，因此只写 `.agents`，避免同一 Skill 在同一客户端出现两次；它们的自有目录仅用于检测、列出与卸载历史安装。
- `--yes` 且未指定 agent 时只写 `.agents/skills/`；`install claude` 会写 `.agents` 与 `.claude`；`uninstall claude` 只删 `.claude` 中的副本。
- 不维护安装状态文件：安装、卸载、更新都靠扫描目标目录中的 `SKILL.md` 判断。
- 目标状态：`missing`（不存在）安装；`same`（内容与可执行位一致）自动跳过；`differs`（同名但内容不同）非交互下报错，需 `--force` 才覆盖；`invalid`（符号链接、普通文件或缺少可解析 `SKILL.md`）只能跳过，`--force` 也不会覆盖。
- `update` 只刷新 `differs` 的项，不联网、不删除快照中已移除的 Skill；`update --self` 不能与 agent、`--skill`、`-g` 同用，经 `npx` 运行或无法判断安装方式时只打印升级命令。
- 写入会先在全部预检通过后，用同级临时目录 + 旧目录备份重命名完成；瞬时错误（`EBUSY`、`EPERM`、`EACCES`、`EMFILE`、`ENFILE`）最多重试 3 次；单个 Skill 失败不影响其它项；`Ctrl+C` / `SIGTERM` 会清理临时目录并恢复备份。`ENOSPC`、`EROFS` 立即失败。
- 退出码：`0` 成功或无事可做；`1` 执行失败（含部分失败）；`2` 参数或用法错误；`3` 存在未处理的冲突；`130` 用户中断。

#### 交互界面（TUI）

在 TTY 中运行 `sk` 进入交互界面：主菜单提供安装、卸载、更新、查看已安装、帮助与版本（数字键 `1`–`6`、`0` 直达，方向键或 `j`/`k` 移动，`Enter` 确认，`q`/`Q`/`Esc` 退出）。

- **安装**：作用域（项目/全局）→ Skill 多选（按分组展示）→ Agent 多选（`.agents` 必装；`claude` 仅当前作用域检测到 `.claude/` 时默认勾选）→ 预览与确认（`[y/N]`，`y` 才执行、默认不执行；`v` 切换详细/简略）→ 冲突处理（默认跳过，仅 `differs` 可覆盖，全部决定后才写盘）→ 执行 → 结果。子流程结束按 `Enter` 返回主菜单。
- **卸载**：作用域 → 选择已安装 Skill（按名称排序）→ 选择安装位置（默认全选）→ 确认删除；含 `[内容已修改]` 的项会二次确认。
- **更新**：列出与内置快照不一致的项，逐项显示修改/新增/删除文件数并提示“更新会覆盖本地修改”；确认后覆盖；无差异时提示 `sk update --self` 获取新内容。
- **查看已安装**：按项目/全局查看 Skill 及各 Agent 目录（`.agents`、`.claude`、`.cursor`、`.gemini`、`.opencode`）状态，`Tab` 切换作用域，`Q` 返回；帮助页与 `sk help` 同源；版本页显示 CLI 版本、快照 commit、Skill 数与 Node 版本。

通用键位：`↑`/`↓` 或 `k`/`j` 移动（首尾循环），`Space` 勾选，`a` 全选，`n` 全不选，`/` 过滤（`Esc` 退出过滤），`Enter` 确认或下一步（安装/卸载/更新预览页用 `y` 确认，`Enter` 返回上一步），`q`/`Esc` 返回，`Ctrl+C` 退出。非 TTY 且无参数执行 `sk` 会打印帮助并以退出码 `2` 结束；`--json` 不进入 TUI。TTY 下不会因终端窄而退回帮助：窄于 60 列时隐藏 banner、截断描述，中文宽字符按双列宽度计算；`--no-color` 与 `NO_COLOR` 生效。

#### 命令名冲突与排查

三个别名照常注册，但可能与已有命令重名：

- Linux 的 procps 提供 `/usr/bin/skill`（同名 `skill`）；
- npm 上的 `skills` 包也注册 `skills` 命令；
- `sk` 也是模糊查找器 skim 的命令名。

推荐优先使用 `sk`，并在安装后按下面步骤检查：

```bash
type -a sk skill skills          # 查看解析到的全部路径及顺序
which -a sk skill skills
npm config get prefix            # 全局 npm 命令通常位于 <prefix>/bin（Windows 为 <prefix>）
echo "$PATH"
```

- 如果调用的不是本包的命令，把 npm 全局 bin 目录放到 `PATH` 更靠前的位置，或直接运行 `npx @koco-co/skills`。
- 全局安装若报 `EEXIST`，说明目标路径已有同名命令；**不要用 `--force` 覆盖他人的命令**，以免破坏系统工具。可先确认并移除/重命名冲突文件（如确实不再需要），或换一个 npm prefix 安装，例如 `npm config set prefix ~/.local && npm install -g @koco-co/skills` 并把 `~/.local/bin` 加入 `PATH`。
- Windows 上优先用 `skills` 或 `sk`；npm 会生成对应的 `.cmd`/`.ps1` shim，若 PowerShell 执行策略阻止脚本，可在 `cmd` 中调用 `where sk` 再用完整路径。

### 方式三：源码 / 本机同步

适合维护者、无法使用 npm 的环境，或希望让通用 Agent 直接读取 `~/.agents/skills/` 的用户：

```bash
git clone https://github.com/koco-co/skills.git
cd skills
node scripts/sync-skills.mjs --install          # 离线：把本地 skills/ 展平复制到 ~/.agents/skills/
node scripts/sync-skills.mjs --sync --install   # 先联网同步上游，再安装
```

- `--install` 只会写入 `~/.agents/skills/<skill>/`，不删除其中已有的外部 Skill；旧副本如有残留不会被自动清理，验收时只列出、不删除。
- 需要联网拉取上游时用 `--sync --install`；普通 `--install` 不联网。
- 除非你明确要求，本仓库约定不修改 `~/.gemini/` 或 `~/.claude/` 中的内容。

### 方式四：根 `plugin.json`（Agent Plugins 规范）

仓库根目录的 `plugin.json` 适配只识别**扁平** `skills/<name>/SKILL.md` 的 Agent Plugins 客户端，因此 `main` 分支保留可读的两级源，由 CI 自动生成一份扁平产物并发布到独立分支 [`dist`](https://github.com/koco-co/skills/tree/dist)（`publish-flat.yml` 在 Skill、根 Manifest、License/README、第三方声明、扁平构建脚本与依赖库等工作流相关文件变更后更新，也可手动或由同步工作流调用；提交信息包含对应的 `main@<sha>`）。这类客户端请直接安装 `dist` 分支，不要把扁平产物提交进 `main`。

`dist` 分支包含全部 15 个 Skill 的扁平目录（`skills/<name>/SKILL.md`）以及 `LICENSE`、`LICENSES/`、`THIRD_PARTY_NOTICES.md`、`README.md` 与根 `plugin.json`；npm 包内快照为两级目录（`cli/assets/skills/<group>/<name>/SKILL.md`），两者都包含同一组 15 个 Skill。

## 平台与依赖

| 场景 | 要求 |
| --- | --- |
| CLI / TUI | Node.js >= 22；macOS、Linux、Windows；除 `update --self` 需联网外无需网络，无需 Python、Git；运行时依赖仅 `@inquirer/prompts`、`picocolors`（随 npm 包安装） |
| 仓库脚本 / 校验 | Node.js >= 22、Git；`--check` / `--sync` 需要网络访问 GitHub；`jq`、`claude`、`agy` 仅用于对应的可选校验 |
| Claude Code 插件 | 支持插件市场的 Claude Code；仅依赖 Node 运行环境之外的 Skill 自身依赖 |
| 上游整包 `ui-ux-pro-max-skill` | 部分 Skill 需要 Python 3 或 Node.js，部分脚本调用外部 API/CLI；依赖与联网行为由各 Skill 的 `SKILL.md` 声明，仓库不代为安装 |
| 其他自建 Skill | 各自的 `SKILL.md` 与脚本声明所需工具（如 `gh`、Python、macOS 辅助功能权限）；CLI 只复制文件 |

## 更新与发布机制

- `sources.json` 登记 4 个上游条目：单 Skill 的 `grill-batch`、`playwright-cli`、`skill-creator`（带 `group`），以及整包 `ui-ux-pro-max-skill`（不带 `group`，镜像 7 个子 Skill）。
- `.github/workflows/sync-skills.yml` 每日定时、手动触发或相关文件推送到 `main` 时运行：先校验结构与 Manifest，再拉取上游；有变更时只提交 `skills/`（提交信息列出新增/删除/更新的 Skill，含整包内子 Skill），随后调用 `publish-flat.yml` 重新发布 `dist`。
- 新增或更新上游内容后，npm 中的 CLI 快照不会自动变化：发布前必须提交 `skills/`、提升 CLI 版本号，再手动构建与发布；CI 不发布 npm 包。
- 自动同步不创建 Issue，也不自动复核第三方许可；新增上游 Skill 或整包子 Skill 时，维护者需按 `AGENTS.md` 的流程复核许可、命名与 `THIRD_PARTY_NOTICES.md`。
- 上游 Skill 正文视为只读输入，生成时只规范化 `SKILL.md` 的 `name` 并统一文件权限；本地自建 Skill 与 `gemini-app` 可直接编辑。

## 本地开发与打包

```bash
npm ci
npm run typecheck
npm test                                       # 构建 CLI、由已跟踪的 skills/ 生成快照，再运行测试
node scripts/sync-skills.mjs --assets --check  # 校验快照与源一致
node scripts/sync-skills.mjs --check           # 校验上游是否过期（联网）
node scripts/validate-repo.mjs                 # 目录/清单/分组等结构与一致性校验
npm pack                                       # prepack 自动构建、生成并校验快照
```

- 全新克隆中共有 15 个受跟踪 Skill；本机 `jav-code-info` 不被跟踪、不进入快照与 tarball。`cli/assets/` 与 `cli/dist/` 均为构建产物，不提交 Git。
- 测试与打包冒烟只使用临时目录与临时 `HOME`/`USERPROFILE`，不会读写真实的 `~/.claude/`、`~/.gemini/`。
- 扁平产物与 tarball 冒烟（本地等价于 CI）：

```bash
node scripts/build-flat.mjs --out /tmp/agent-skills-flat
node scripts/validate-flat.mjs /tmp/agent-skills-flat
node scripts/smoke-cli.mjs                     # npm pack 后验证 tarball 清单、安装与命令冒烟
```

CI 矩阵为 Node 22 × Ubuntu / macOS / Windows，详见 `.github/workflows/cli.yml`。完整的仓库约定、`sources.json` 规则与校验清单见 [`AGENTS.md`](AGENTS.md)。

## 许可证

本项目采用 [MIT License](LICENSE)。自建 Skill 按 MIT 分发；随仓与上游同步的第三方 Skill 的来源、版权与许可证记录在 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)，完整许可证原文保存在 [`LICENSES/`](LICENSES)，上游 Skill 目录内自带的许可证文件随镜像原样保留。许可证条款保留英文原文。npm tarball 与 `dist` 产物都会包含 `LICENSE`、`LICENSES/` 与 `THIRD_PARTY_NOTICES.md`。
