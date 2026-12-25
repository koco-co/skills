<div align="center">

# Agent Skills

**面向 Coding Agent 的精选 Skills 合集，以单一 Plugin (`agent-skills`) 统一分发。**

[![Version](https://img.shields.io/badge/version-0.5.0-2563eb?style=flat-square)](plugin.json)
[![Skills](https://img.shields.io/badge/skills-6-059669?style=flat-square)](#已收录-skill)
[![Sync Workflow](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml)
[![License](https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square)](LICENSE)
[![Clients](https://img.shields.io/badge/clients-Claude%20Code%20%7C%20Codex%20%7C%20Antigravity%20%7C%20DSH-475569?style=flat-square)](#快速安装)

[已收录 Skill](#已收录-skill) · [快速安装](#快速安装) · [同步与架构](#同步与架构) · [收录标准](#收录标准) · [目录结构](#目录结构) · [许可证](#许可证)

</div>

---

由个人维护的 Agent Skills 合集，收录经过实际使用验证的实用 Skill，并按统一规范打包分发给多个主流 Coding Agent 客户端。

- **本地自建**：暂无合适上游时自行编写，直接维护在 `skills/`，按 MIT License 分发。
- **上游同步**：在 [`sources.json`](sources.json) 中登记来源，由 GitHub Actions 每日检查并自动镜像更新。

> 面向仓库维护者的开发约束、Manifest 约定与校验清单见 [`AGENTS.md`](AGENTS.md)。

## 已收录 Skill

当前公开收录 **6** 个 Skill（3 个本地自建 + 3 个上游同步）：

### 本地自建

| Skill | 协议 | 适用场景 |
| --- | --- | --- |
| [`grill-me`](skills/grill-me/SKILL.md) | MIT | 一对一单问深度访谈，逐个对齐设计决策与需求细节 |
| [`git-dev-workflow`](skills/git-dev-workflow/SKILL.md) | MIT | 端到端 Git 研发交付：建单 → 编码 → 验证 → 提交推送 → 回写关单 |
| [`repo-health-check`](skills/repo-health-check/SKILL.md) | MIT | 仓库级周期性体检与技术债治理，按 P0/P1/P2 分批清理 |

### 上游同步

| Skill | 上游来源 | 协议 | 适用场景 |
| --- | --- | --- | --- |
| [`grill-batch`](skills/grill-batch/SKILL.md) | [`mattpocock/skills`](https://github.com/mattpocock/skills/tree/main/skills/productivity/grilling) | MIT | 按设计树分轮批量提问，快速展开与系统性打磨方案 |
| [`playwright-cli`](skills/playwright-cli/SKILL.md) | [`microsoft/playwright-cli`](https://github.com/microsoft/playwright-cli/tree/main/skills/playwright-cli) | Apache-2.0 | 驱动浏览器自动化、运行与生成 Playwright 测试 |
| [`skill-creator`](skills/skill-creator/SKILL.md) | [`anthropics/skills`](https://github.com/anthropics/skills/tree/main/skills/skill-creator) | Apache-2.0 | 创建、评测、基准对比并持续优化 Agent Skill |

<details>
<summary><b>展开查看各 Skill 的核心能力与前置依赖</b></summary>

<br>

- **`grill-me`（本地自建）**
  - 采用一对一访谈方式，每次只提出一个问题，并给出推荐答案，沿设计树逐步澄清任务边界与关键取舍。
  - 无额外依赖，适合在动手前深入对齐方案。

- **`git-dev-workflow`（本地自建）**
  - 覆盖 Issue 查重与建单、规范编码、真实本地验证、原子化提交推送、Issue 回写关单的完整链路。
  - 内置 [`feature` / `bug` / `task` 三套 Issue 模板](skills/git-dev-workflow/templates/)，适合将一条代码变更需求闭环交付。
  - 依赖 Git 仓库；完整的建单与回写关单流程需配置 GitHub 远端及已认证的 `gh` CLI（非 GitHub 远端或 `gh` 不可用时自动跳过建单回写，仍支持正常编码、验证与提交推送；无远端时降级为本地提交）。

- **`repo-health-check`（本地自建）**
  - 面向代码仓库的系统性体检，支持**全量 8 维度体检**与**定向单维度排查**（大仓库/多包 monorepo 先出概览收敛范围）：先按 **P0 / P1 / P2** 风险分级输出清单，经确认后再分批治理。
  - 内置只读粗筛脚本与报告模板（见 [`references/`](skills/repo-health-check/references/) 与 [`scripts/`](skills/repo-health-check/scripts/)）。

- **`grill-batch`（上游同步）**
  - 由 [`mattpocock/skills`](https://github.com/mattpocock/skills) 的 `skills/productivity/grilling` 同步而来。
  - 按设计树的当前前沿（frontier）在一轮内批量抛出独立问题，并附推荐答案，适合快速展开多维度讨论。

- **`playwright-cli`（上游同步）**
  - 由 Microsoft 维护，覆盖页面操作、网络拦截、存储状态管理、trace 与视频录制，以及 Playwright 测试生成。
  - **前置依赖**：Node.js 20 或更高版本，并需全局安装 `@playwright/cli`。

- **`skill-creator`（上游同步）**
  - 由 Anthropic 维护，覆盖需求访谈、Skill 编写与迭代、评测运行、基准对比及触发描述（description）调优。
  - 内置评测查看器、参考文档与辅助脚本，适合把可复用工作流沉淀为规范 Skill。

</details>

## 快速安装

本仓库以单一 Plugin `agent-skills` 分发，按你使用的客户端选择对应方式：

### Claude Code

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

### Codex

```bash
codex plugin marketplace add koco-co/skills
codex plugin add agent-skills@skills
```

随后在 `~/.codex/config.toml` 或项目内的 `.codex/config.toml` 中启用：

```toml
[plugins."agent-skills@skills"]
enabled = true
```

### Antigravity

```bash
agy plugin install https://github.com/koco-co/skills
```

### DeepSeek Harness

DeepSeek Harness（DSH）会自动读取 `<project>/.agents/skills`（项目级）或 `~/.agents/skills`（用户级）。本仓库已自动生成 `.agents/skills/` 作为 DSH 镜像：

- **项目级使用**：克隆仓库并直接作为 DSH 项目打开即可自动发现所有 Skill。
- **用户级安装**：

```bash
git clone https://github.com/koco-co/skills.git
mkdir -p ~/.agents/skills
cp -R .agents/skills/. ~/.agents/skills/
```

## 同步与架构

仓库以 `skills/` 作为 Plugin 的**唯一正式 Skill 源**，并通过 [`scripts/sync-skills.mjs`](scripts/sync-skills.mjs) 维护上游同步与 `.agents/skills/` 客户端镜像：

```mermaid
flowchart LR
    U["上游仓库<br/>(sources.json)"] --> S["sync-skills.mjs<br/>+ GitHub Actions"]
    L["本地自建 Skill<br/>(skills/*)"] --> S
    S --> P["正式目录<br/>skills/"]
    P --> M["DSH 镜像<br/>.agents/skills/"]
    P --> C1["Claude Code / Codex<br/>Antigravity Plugin"]
    M --> C2["DeepSeek Harness"]
```

### `sources.json` 配置格式

仅登记需要自动跟踪的上游 Skill，自动同步**不会**主动发现新 Skill：

```json
{
  "<skill-name>": {
    "repo": "owner/repo",
    "ref": "main",
    "path": "上游 Skill 目录相对路径"
  }
}
```

- `path` 必须指向包含 `SKILL.md` 的上游目录，同步时会整目录镜像到 `skills/<skill-name>/` 并清理上游已移除文件。
- 同步时仅将 `SKILL.md` frontmatter 的 `name` 统一为键名，其余正文、附属文件与可执行位保持上游原样（普通文件 `0644`，可执行文件 `0755`）。
- 自动忽略 `.DS_Store`、`Thumbs.db`、`desktop.ini`、`__MACOSX` 等系统元数据。
- 自建 Skill 无需登记到 `sources.json`，直接创建 `skills/<name>/SKILL.md` 即可。

### 本地同步与校验

```bash
# 拉取上游更新并重新生成 .agents/skills/ 镜像
node scripts/sync-skills.mjs

# 仅检查生成内容与镜像是否最新（过期时以非零状态退出）
node scripts/sync-skills.mjs --check
```

GitHub Actions（[`.github/workflows/sync-skills.yml`](.github/workflows/sync-skills.yml)）会在以下时机自动执行同步，并在有变更时提交到 `main`：

- 每天定时运行（`03:17 UTC`）
- 手动触发 `workflow_dispatch`
- `sources.json` 或 `skills/**` 的变更推送到 `main`

## 收录标准

- **实际使用优先**：以真实高频需求为前提，避免无目的收集。
- **可维护且可再分发**：上游仍在持续维护，且许可证允许再分发。
- **安全可审计**：不包含破坏性脚本、过度权限或来源不明的可执行内容。
- **不重复造轮子**：无合适上游时再自行编写。

新增上游 Skill 时，请同步更新 [`sources.json`](sources.json)、[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与本文件表格，并按 [`AGENTS.md`](AGENTS.md) 中的校验命令完成检查。

## 目录结构

<details>
<summary><b>展开查看仓库目录树</b></summary>

```text
.
├── plugin.json                       # Agent Plugins manifest（Codex）
├── .antigravity-plugin/plugin.json   # Antigravity manifest
├── .claude-plugin/
│   ├── plugin.json                   # Claude Code plugin manifest
│   └── marketplace.json              # Claude Code marketplace
├── .agents/
│   ├── plugins/marketplace.json      # Codex + Antigravity marketplace
│   └── skills/                       # 自动生成的 DSH 镜像（勿手动编辑）
├── sources.json                      # 上游 Skill 登记表
├── skills/                           # Plugin 唯一正式 Skill 源
│   ├── git-dev-workflow/
│   │   ├── SKILL.md
│   │   └── templates/                # 内置 feature / bug / task Issue 模板
│   ├── grill-batch/                  # 上游同步（勿手动编辑）
│   ├── grill-me/
│   │   └── SKILL.md
│   ├── playwright-cli/               # 上游同步（勿手动编辑）
│   │   ├── SKILL.md
│   │   └── references/               # 按需加载的详细参考文档
│   ├── repo-health-check/
│   │   ├── SKILL.md
│   │   ├── references/               # 体检维度与报告模板
│   │   └── scripts/                  # 只读粗筛脚本
│   └── skill-creator/                # 上游同步（勿手动编辑）
├── scripts/
│   └── sync-skills.mjs               # 上游拉取与镜像生成脚本
├── .github/workflows/
│   └── sync-skills.yml               # 每日自动同步工作流
├── LICENSES/
│   └── Apache-2.0.txt                # Apache License 2.0 原文
├── LICENSE                           # 本仓库 MIT License
├── THIRD_PARTY_NOTICES.md            # 上游来源、版权与许可声明
└── AGENTS.md                         # 仓库维护规范与校验清单
```

</details>

## 许可证

本仓库整体及本地自建 Skill（`grill-me`、`git-dev-workflow`、`repo-health-check`）均采用 [MIT License](LICENSE) 分发。上游 Skill 遵循各自的原始许可证：

| Skill | 上游仓库 | 版权与协议 |
| --- | --- | --- |
| `grill-batch` | [`mattpocock/skills`](https://github.com/mattpocock/skills) | Copyright (c) 2026 Matt Pocock · MIT License |
| `playwright-cli` | [`microsoft/playwright-cli`](https://github.com/microsoft/playwright-cli) | Copyright (c) Microsoft Corporation · [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `skill-creator` | [`anthropics/skills`](https://github.com/anthropics/skills/tree/main/skills/skill-creator) | Anthropic · [Apache-2.0](LICENSES/Apache-2.0.txt) |

完整第三方版权信息与许可证原文见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)、[`LICENSE`](LICENSE) 与 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt)。
