# skills

One agent skill, distributed as an agent plugin:

- **`grill-me`** — a relentless interview that sharpens a plan, decision, or idea. The agent builds a design tree, asks the current frontier of questions in rounds, and recommends an answer for each question. Manual invocation only.

Upstream: [`mattpocock/skills` — grill-me](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md).

## Install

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

Then enable it in `~/.codex/config.toml` (or a project `.codex/config.toml`):

```toml
[plugins."grill-me@skills"]
enabled = true
```

### Antigravity

```bash
agy plugin install https://github.com/koco-co/skills
```

### DeepSeek Harness

DSH reads project skills from `<project>/.agents/skills` and user skills from `~/.agents/skills`. This repository ships the skill at both `skills/grill-me` (plugin source) and `.agents/skills/grill-me` (DSH mirror).

Open a clone of this repository as a DSH project and the skill is discovered automatically. To install it for every project:

```bash
git clone https://github.com/koco-co/skills.git
mkdir -p ~/.agents/skills
cp -R skills/.agents/skills/grill-me ~/.agents/skills/
```

## How it is built

The skill is generated from three upstream files:

| Output | Source |
| --- | --- |
| `skills/grill-me/SKILL.md` | `grill-me` frontmatter + `grilling` body |
| `.agents/skills/grill-me/SKILL.md` | Same content, DSH mirror |
| `skills/grill-me/agents/openai.yaml` | `grill-me/agents/openai.yaml` |

`.github/workflows/sync-skill.yml` runs daily and on manual dispatch. It commits upstream changes directly to `main`. To sync locally:

```bash
node scripts/sync-skill.mjs
node scripts/sync-skill.mjs --check   # fail if generated files are stale
```

Do not edit the generated `SKILL.md` files by hand.

## Layout

```text
.
├── plugin.json                       # Agent Plugins manifest (Codex)
├── .antigravity-plugin/plugin.json   # Antigravity manifest
├── .claude-plugin/
│   ├── plugin.json                   # Claude Code plugin
│   └── marketplace.json              # Claude Code marketplace
├── .agents/
│   ├── plugins/marketplace.json      # Codex + Antigravity marketplace
│   └── skills/grill-me/SKILL.md      # Generated DSH mirror
├── skills/grill-me/                  # Canonical plugin skill
├── scripts/sync-skill.mjs
└── .github/workflows/sync-skill.yml
```

## License

MIT. The `grill-me` skill content is derived from [`mattpocock/skills`](https://github.com/mattpocock/skills), Copyright (c) 2026 Matt Pocock, under the MIT License. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
