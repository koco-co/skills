# Agent Skills

个人维护的 agent skill 合集，以一个 agent plugin 的形式分发。

收录两类 skill：

- **上游已有且好用**：在 `sources.json` 登记来源，GitHub Action 每天跟踪更新。
- **没有合适上游**：自己编写，直接放进 `skills/`。

## 已收录

| Skill | 来源 | 维护方式 |
| --- | --- | --- |
| [`grill-me`](skills/grill-me/SKILL.md) | [`mattpocock/skills`](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md) | 上游自动同步 |

`grill-me` 通过持续追问打磨计划、决策或想法。Agent 会构建设计树，按轮次提问当前可以推进的决策，并为每个问题给出推荐答案。仅支持手动调用。

## 安装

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

然后在 `~/.codex/config.toml`（或项目内的 `.codex/config.toml`）中启用：

```toml
[plugins."agent-skills@skills"]
enabled = true
```

### Antigravity

```bash
agy plugin install https://github.com/koco-co/skills
```

### DeepSeek Harness

DSH 会从 `<project>/.agents/skills` 读取项目级 skill，从 `~/.agents/skills` 读取用户级 skill。本仓库的 `skills/` 是 plugin 源，`.agents/skills/` 是供 DSH 使用的镜像。

将本仓库 clone 后作为 DSH 项目打开，所有 skill 都会被自动发现。若要安装到所有项目：

```bash
git clone https://github.com/koco-co/skills.git
mkdir -p ~/.agents/skills
cp -R .agents/skills/. ~/.agents/skills/
```

## 收录与同步

`sources.json` 只登记需要自动跟踪的上游 skill。Action 不会主动发现新 skill，收录哪些由维护者决定。

```json
{
  "<skill-name>": {
    "repo": "owner/repo",
    "ref": "main",
    "frontmatter": "上游 frontmatter 文件路径",
    "body": "上游正文文件路径",
    "files": {
      "上游文件路径": "skills/<skill-name>/本地路径"
    }
  }
}
```

- `frontmatter` 可省略，此时与 `body` 使用同一个文件。
- 生成的 skill 会被强制命名为 `sources.json` 中的键名。
- `files` 可省略，用于同步 `agents/openai.yaml` 等附属文件。

本地同步：

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check   # 生成文件或镜像过期时以非零状态退出
```

脚本会完成两件事：

1. 按 `sources.json` 拉取上游内容，写入 `skills/<name>/`。
2. 把 `skills/` 下的所有 skill（包括自建 skill）镜像到 `.agents/skills/`。

自建 skill 不需要登记到 `sources.json`，直接创建 `skills/<name>/SKILL.md` 即可；同步脚本和 Action 会补齐 DSH 镜像。

## 收录原则

- 自己会实际使用，而不是单纯收集。
- 上游仍在维护，许可证允许再分发。
- 不包含破坏性脚本、过度权限或来源不明的可执行内容。
- 没有合适上游时再自建，避免为了收录而重复造轮子。

新增上游 skill 时，同时更新 `THIRD_PARTY_NOTICES.md` 中的来源与许可证信息；自建 skill 按本仓库的 MIT License 分发。

## 目录结构

```text
.
├── plugin.json                       # Agent Plugins manifest（Codex）
├── .antigravity-plugin/plugin.json   # Antigravity manifest
├── .claude-plugin/
│   ├── plugin.json                   # Claude Code plugin
│   └── marketplace.json              # Claude Code marketplace
├── .agents/
│   ├── plugins/marketplace.json      # Codex + Antigravity marketplace
│   └── skills/                       # 生成的 DSH 镜像
├── sources.json                      # 上游 skill 登记表
├── skills/                           # plugin 的正式 skill 目录
│   └── grill-me/
├── scripts/sync-skills.mjs
└── .github/workflows/sync-skills.yml
```

## License

MIT。`grill-me` 派生自 [`mattpocock/skills`](https://github.com/mattpocock/skills)，Copyright (c) 2026 Matt Pocock，依据 MIT License 使用。`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 中的 MIT 条款保留英文原文，以保持法律效力。
