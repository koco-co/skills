<p align="center">
  <img src="https://raw.githubusercontent.com/koco-co/skills/main/assets/icon.png" width="96" height="96" alt="Agent Skills" />
</p>

<h1 align="center">Agent Skills</h1>

<p align="center">
  个人维护的 Agent Skills 合集，同时以 <strong>Agent Plugin</strong>（<code>agent-skills</code>）与<strong>离线 CLI</strong>（<code>@koco-co/skills</code>）两种形态分发。
</p>

<p align="center">
  <a href="plugin.json"><img src="https://img.shields.io/badge/plugin-0.7.0-blue.svg" alt="Plugin Version" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/cli-0.3.0-0969da.svg" alt="CLI Version" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D22-339933.svg" alt="Node.js >= 22" /></a>
  <a href="https://github.com/koco-co/skills/actions/workflows/validate-skills.yml"><img src="https://github.com/koco-co/skills/actions/workflows/validate-skills.yml/badge.svg" alt="Validate Skills" /></a>
  <a href="https://github.com/koco-co/skills/actions/workflows/cli.yml"><img src="https://github.com/koco-co/skills/actions/workflows/cli.yml/badge.svg" alt="CLI CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>简体中文</strong>
</p>

CLI 内置全部 **17 个受跟踪 Skill** 的只读快照，无需克隆仓库或联网即可安装、更新与卸载（仅 `sk update --self` 需要联网）。

## 收录内容

仓库采用 `skills/<分组或整包>/<skill>/` 两级结构：

| 目录 | 定位 | Skill | 来源 |
| --- | --- | --- | --- |
| `skills/develop/` | 写代码、测代码 | `git-dev-workflow`、`repo-health-check`、`playwright-cli` | 前两个本地维护；`playwright-cli` 上游同步 |
| `skills/docs/` | 内容与文档处理、绘图 | `markitdown`、`archify`、`kaf-ebook` | `markitdown` 与 `kaf-ebook` 本地维护；`archify` 上游同步 |
| `skills/plan/` | 动手前对齐需求 | `grill-me`、`grill-batch` | `grill-me` 本地维护；`grill-batch` 上游同步 |
| `skills/agent/` | 扩展和调度 AI 代理 | `skill-creator`、`gemini-app` | `skill-creator` 上游同步；`gemini-app` 随仓分发第三方 |
| `skills/ui-ux-pro-max-skill/` | 设计与 UI/UX 整包（保持不动） | `ui-ux-pro-max`、`design`、`design-system`、`ui-styling`、`banner-design`、`brand`、`slides` | 上游整包同步（`nextlevelbuilder/ui-ux-pro-max-skill`） |

- 完整分组索引见 [`skills/README.md`](skills/README.md)。
- `skills/private/` 仅本机使用：仅跟踪 `skills/private/.gitkeep`，其余内容全部被 Git 忽略，不进入 CLI 快照、npm 包、`dist` 或 Plugin 清单。

> **使用前须知**
> - **外部 API**：`ui-ux-pro-max-skill/design` 的部分脚本在用户主动调用时会读取 `~/.claude/.env` 等文件中的 API Key 并请求第三方服务，用前请先阅读对应 `SKILL.md`。同步、校验、CLI 与 CI 均不会执行任何 Skill 脚本，也不代装运行依赖。
> - **重名冲突**：`design`、`brand`、`slides` 等名称较通用，安装前可用 `sk install --dry-run` 预览；遇到内容不同的同名目录默认拒绝覆盖，需显式加 `--force`。
> - **字体许可**：`ui-styling/canvas-fonts/` 全部 54 个 TTF 均为 SIL OFL 1.1 授权；其中 `IBMPlexSerif` 与 `InstrumentSerif` 在上游缺少独立 `*-OFL.txt`，已通过内嵌元数据核实并记入 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)（完整原文见 [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)）。

## 快速开始

### 方式一：离线 CLI（推荐）

需要 **Node.js >= 22**（支持 macOS、Linux、Windows）。

```bash
# 免安装直接进入交互界面（TUI）
npx @koco-co/skills

# 或全局安装
npm install -g @koco-co/skills
sk
```

> `@koco-co/skills` 由维护者手动发布到 npm。若当前源尚未发布对应版本，可使用下方方式。

### 方式二：Claude Code 插件市场

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

`.claude-plugin/plugin.json` 声明了四个公开分组与上游整包目录，安装后自动发现全部 17 个受跟踪 Skill。

### 方式三：Agent Plugins（`dist` 分支）

仅识别扁平 `skills/<name>/SKILL.md` 的客户端，请安装自动构建的 [`dist`](https://github.com/koco-co/skills/tree/dist) 分支。相关变更经审查合并到 `main` 后，CI 自动重建并发布 `dist`。

### 方式四：从源码构建并安装

```bash
git clone https://github.com/koco-co/skills.git
cd skills
npm ci
npm run build
node scripts/sync-skills.mjs --assets
node cli/dist/cli.js install --global --yes
```

本机安装统一由 CLI 完成（不会复制 `skills/private/`）。

## CLI 用法

三个命令别名 `sk`、`skill`、`skills` 指向同一入口（推荐优先使用 `sk`）：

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
sk list                              # 查看内置 Skill 及当前项目安装状态
sk list -g --installed --json        # 全局已安装项（JSON）
sk install --yes                     # 安装全部 Skill 到当前项目 .agents/skills/
sk install --dry-run                 # 仅预览计划，不写入文件
sk install claude -g --yes --skill kaf-ebook
sk list --group develop              # 按分组查看
sk install --group plan --yes        # 按分组安装（可与 --skill 取并集）
sk uninstall --skill kaf-ebook --yes # 非交互卸载必须指定 --skill 或 --group
sk update --yes                      # 用内置快照刷新有差异的已安装项
sk update --self --yes               # 升级 CLI 自身
```

### 作用域与 Agent 目录

默认以**当前工作目录**为根（不向上查找 Git 根）；`-g/--global` 以 `$HOME` 为根。当前目录等于 `$HOME` 且未带 `-g` 时，CLI 会提示路径重合。

| Agent | 项目目录 | 全局目录 | 读取 `.agents` | `install` 写入 |
| --- | --- | --- | --- | --- |
| `universal` | `.agents/skills/` | `~/.agents/skills/` | 是 | `.agents/skills/` |
| `codex` | `.agents/skills/` | `~/.agents/skills/` | 是 | `.agents/skills/` |
| `cursor` | `.cursor/skills/` | `~/.cursor/skills/` | 是 | `.agents/skills/` |
| `gemini` | `.gemini/skills/` | `~/.gemini/skills/` | 是 | `.agents/skills/` |
| `opencode` | `.opencode/skills/` | `$XDG_CONFIG_HOME/opencode/skills/`（默认 `~/.config/opencode/skills/`） | 是 | `.agents/skills/` |
| `claude` | `.claude/skills/` | `~/.claude/skills/` | 否 | `.agents/skills/` + `.claude/skills/` |

<details>
<summary><strong>CLI 行为、退出码与 TUI 键位</strong></summary>

- **安装与卸载规则**：`codex`、`cursor`、`gemini`、`opencode` 均读取 `.agents/skills/`，避免重复写入；`--yes` 且未指定 agent 时只写 `.agents/skills/`。卸载时省略 agent 会清理该作用域全部已安装位置；`claude` 只删 `.claude/skills/`；`codex` 只删 `.agents/skills/`；`cursor`、`gemini`、`opencode` 会删 `.agents/skills/` 并同步清理历史自有目录。
- **无状态判定**：靠扫描 `SKILL.md` 判断状态（`missing`、`same`、`differs`、`invalid`）。`same` 自动跳过；`differs` 非交互下报错（退出码 `3`），需 `--force` 覆盖；`invalid`（符号链接、普通文件、缺少可解析 `SKILL.md`）即使加 `--force` 也不会覆盖。
- **更新**：`update` 离线刷新 `differs` 项，不删除快照中已移除的 Skill（`--force` 仅作参数对称保留）。`update --self` 不能与 agent、`--skill`、`-g` 同用；通过 `npx` 或无法识别安装方式时只打印升级命令。
- **可靠性与退出码**：写入前完成预检，经临时目录与备份原子替换，瞬时文件错误最多重试 3 次，中断时清理并恢复备份。退出码：`0` 成功/无变更、`1` 失败、`2` 参数错误、`3` 冲突、`130` 用户中断。
- **非交互与 JSON**：`--json` 时 stdout 仅输出单个 JSON 对象，诊断走 stderr；写命令在非交互或 `--json` 下必须带 `--yes` 或 `--dry-run`。
- **TUI 键位**：`↑`/`↓`（`k`/`j`）移动、`Space` 勾选、`a` 全选、`n` 清空、`d` 展开/关闭完整描述抽屉、`/` 过滤（`Esc` 退出过滤）、`Enter` 确认（预览页按 `y` 确认、`v` 切换详细）、`q`/`Esc` 返回、`Ctrl+C` 退出（`130`）。非 TTY 无参数运行 `sk` 输出帮助并退出 `2`；宽度小于 60 列自动隐藏 ASCII Banner；支持 `--no-color` 与 `NO_COLOR`。

</details>

<details>
<summary><strong>命令名冲突排查</strong></summary>

`skill`（Linux procps `/usr/bin/skill`）、`skills`（npm 同名包）和 `sk`（skim）可能与本机已有命令重名，推荐优先使用 `sk`，排查命令：

```bash
type -a sk skill skills
npm config get prefix
echo "$PATH"
```

- 全局安装若报 `EEXIST`，**不要用 `--force` 覆盖系统或其他工具命令**；可调整 `PATH`、更换独立 npm prefix 或直接使用 `npx @koco-co/skills`。
- Windows 下若 PowerShell 阻止 `.ps1` shim，可在 `cmd` 中通过 `where sk` 获取完整路径调用。

</details>

## 本地开发与维护

<details>
<summary><strong>常用命令与上游同步约定</strong></summary>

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

- `sources.json` 的 `ref` 必须是已审查的完整 40 位小写 commit SHA。CI（`validate-skills.yml`）只读校验，不拉取可变分支、不推送 `main`；`publish-flat.yml` 仅基于合并到 `main` 的已审查内容发布 `dist`。
- `cli/assets/` 与 `cli/dist/` 由脚本本地生成，不提交 Git。
- `build-flat --out` 只允许写入仓库外目录并原子替换目标；对无法识别的非空目录默认拒绝覆盖（使用 `--force` 前请先备份），生成后需另行运行 `validate-flat.mjs`。
- 完整维护规则与发布约定见 [`AGENTS.md`](AGENTS.md) 与 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

</details>

## 相关文档

- [贡献指南（EN）](CONTRIBUTING.md) · [行为准则（EN）](CODE_OF_CONDUCT.md) · [安全策略（EN）](SECURITY.md)
- [变更记录](CHANGELOG.md) · [Skills 目录索引](skills/README.md) · [仓库协作规范](AGENTS.md)

## 许可证

本项目采用 [MIT License](LICENSE)。第三方 Skill 的来源、版权与许可证见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)，许可证原文保存在 [`LICENSES/`](LICENSES) 及各上游镜像目录。npm tarball 与 `dist` 分支均包含 `LICENSE`、`LICENSES/` 与 `THIRD_PARTY_NOTICES.md`。
