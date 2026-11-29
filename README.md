# skills

一个以 agent plugin 形式分发的 agent skill：

- **`grill-me`** —— 通过持续追问打磨计划、决策或想法。Agent 会构建设计树，按轮次提问当前可以推进的决策，并为每个问题给出推荐答案。仅支持手动调用。

上游：[`mattpocock/skills` — grill-me](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md)。

## 安装

### Claude Code

```text
/plugin marketplace add koco-co/skills
/plugin install grill-me@skills
```

### Codex

```bash
codex plugin marketplace add koco-co/skills
codex plugin add grill-me@skills
```

然后在 `~/.codex/config.toml`（或项目内的 `.codex/config.toml`）中启用：

```toml
[plugins."grill-me@skills"]
enabled = true
```

### Antigravity

```bash
agy plugin install https://github.com/koco-co/skills
```

### DeepSeek Harness

DSH 会从 `<project>/.agents/skills` 读取项目级 skill，从 `~/.agents/skills` 读取用户级 skill。本仓库同时提供两份内容：`skills/grill-me`（plugin 源）和 `.agents/skills/grill-me`（DSH 镜像）。

将本仓库 clone 后作为 DSH 项目打开，skill 会被自动发现。若要安装到所有项目：

```bash
git clone https://github.com/koco-co/skills.git
mkdir -p ~/.agents/skills
cp -R skills/.agents/skills/grill-me ~/.agents/skills/
```

## 实现方式

skill 由三个上游文件生成：

| 输出 | 来源 |
| --- | --- |
| `skills/grill-me/SKILL.md` | `grill-me` 的 frontmatter + `grilling` 的正文 |
| `.agents/skills/grill-me/SKILL.md` | 与上一行内容一致，供 DSH 使用 |
| `skills/grill-me/agents/openai.yaml` | `grill-me/agents/openai.yaml` |

`.github/workflows/sync-skill.yml` 每天运行，也支持手动触发；检测到上游变更时会直接提交到 `main`。本地同步：

```bash
node scripts/sync-skill.mjs
node scripts/sync-skill.mjs --check   # 生成文件过期时以非零状态退出
```

不要手动编辑生成的 `SKILL.md`。`SKILL.md` 正文来自上游，保持英文原文；翻译正文会导致每次同步都产生额外 diff。项目自身的文案、文档和注释以中文为主，专业术语保留英文。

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
│   └── skills/grill-me/SKILL.md      # 生成的 DSH 镜像
├── skills/grill-me/                  # plugin 的正式 skill
├── scripts/sync-skill.mjs
└── .github/workflows/sync-skill.yml
```

## License

MIT。`grill-me` skill 内容派生自 [`mattpocock/skills`](https://github.com/mattpocock/skills)，Copyright (c) 2026 Matt Pocock，依据 MIT License 使用。`LICENSE` 与 `THIRD_PARTY_NOTICES.md` 中的 MIT 条款保留英文原文，以保持法律效力。
