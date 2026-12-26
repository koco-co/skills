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

- Codex：
  codex plugin marketplace add koco-co/skills
  codex plugin add agent-skills@skills
  然后在 ~/.codex/config.toml 或项目 .codex/config.toml 中启用 [plugins."agent-skills@skills"] enabled = true

- Antigravity：
  agy plugin install https://github.com/koco-co/skills

- DeepSeek Harness：
  克隆仓库，并将 .agents/skills/ 下的内容复制到 ~/.agents/skills/（用户级）或当前项目的 .agents/skills/（项目级）

完成后请告诉我安装位置和是否需要重启或重新加载会话。
```

## 自动同步与维护

- `skills/` 是所有 Skill 的唯一正式来源，`.agents/skills/` 为自动生成的镜像目录。
- 上游来源登记在 [`sources.json`](sources.json)，由 [`.github/workflows/sync-skills.yml`](.github/workflows/sync-skills.yml) 每日定时检查（`03:17 UTC`）并在有变更时自动提交。
- 本地手动执行与检查：

```bash
node scripts/sync-skills.mjs          # 同步上游并更新镜像
node scripts/sync-skills.mjs --check  # 仅检查是否过期
```

维护规范与校验命令见 [`AGENTS.md`](AGENTS.md)。

## 许可证

本仓库以 [MIT License](LICENSE) 分发；第三方上游内容的来源、版权与许可证原文见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与 [`LICENSES/`](LICENSES/)。
