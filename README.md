<div align="center">

<img src="assets/icon.png" alt="Agent Skills" width="80" />

# Agent Skills

**Curated Agent Skills, distributed as a single plugin.**

[![Sync Workflow](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml/badge.svg)](https://github.com/koco-co/skills/actions/workflows/sync-skills.yml)
[![Version](https://img.shields.io/badge/version-0.5.0-2563eb?style=flat-square)](plugin.json)
[![License](https://img.shields.io/badge/license-MIT-f59e0b?style=flat-square)](LICENSE)

</div>

面向 Coding Agent 的实用 Skills 合集，以单一 Plugin（`agent-skills`）统一分发，并通过 GitHub Actions 每日检查与同步上游更新。

## 快速安装

直接复制以下提示词发给你正在使用的 Agent，它会自动识别客户端并完成安装：

```text
请帮我从 https://github.com/koco-co/skills 安装 `agent-skills` 插件（根据你当前所处的客户端选择对应方式，不要重复安装）：

- Claude Code：
  /plugin marketplace add koco-co/skills
  /plugin install agent-skills@skills

- 通用 / DeepSeek Harness（用户级）：
  克隆仓库，运行 `node scripts/sync-skills.mjs --install`（或将 `skills/` 下内容复制到 `~/.agents/skills/`）

完成后请告诉我安装位置和是否需要重启或重新加载会话。
```

## 自动同步与维护

- `skills/` 是所有 Skill 的唯一正式来源。
- 上游来源登记在 [`sources.json`](sources.json)，由 [`.github/workflows/sync-skills.yml`](.github/workflows/sync-skills.yml) 每日定时检查（`03:17 UTC`）并在有变更时自动提交。
- 本地手动执行与检查：

```bash
node scripts/sync-skills.mjs                  # 同步上游 Skill 到 skills/
node scripts/sync-skills.mjs --check          # 仅检查上游 Skill 是否过期
node scripts/sync-skills.mjs --install        # 离线同步本地 skills/ 到 ~/.agents/skills/
node scripts/sync-skills.mjs --sync --install # 先同步上游，再安装到 ~/.agents/skills/
```

维护规范与校验命令见 [`AGENTS.md`](AGENTS.md)。

## 收录说明与安全提示

- 目录按分组组织：`skills/private/`（自建或随仓分发、偏个人用途，**不代表不公开**）、`skills/develop/`、`skills/other/`、`skills/ui-ux-pro-max-skill/`（上游整包）。完整 Skill 列表与安装方式见后续文档更新。
- `ui-ux-pro-max-skill` 为上游整包镜像（来源与许可见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)）。其中 `design` 的部分脚本会读取 `~/.claude/.env`、`~/.claude/skills/.env` 或 Skill 目录内的 `.env` 中的 API Key，并调用 Gemini、Atlas Cloud、MuAPI、MartLLM、WorldRouter 等第三方生成服务；本仓库的同步、校验与 CI **不会执行这些联网脚本**。使用前请自行审查脚本并谨慎配置密钥。
- 部分上游 Skill 依赖 Python 或 Node.js（如 `design`、`ui-ux-pro-max`、`ui-styling` 等）；本仓库及 CLI 只负责分发文件，不执行 Skill 脚本、不安装依赖。`ui-styling/canvas-fonts/` 随包附带字体及其许可文件，核对结果见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。

## 许可证

本仓库以 [MIT License](LICENSE) 分发；第三方上游内容的来源、版权与许可证原文见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与 [`LICENSES/`](LICENSES/)。
