# AGENTS.md

## What this repository is

A single-skill agent plugin. The only skill is `grill-me`; it is generated from `mattpocock/skills` and distributed to Claude Code, Codex, Antigravity, and DeepSeek Harness.

## Source of truth

- `skills/grill-me/SKILL.md` is the canonical plugin skill.
- `.agents/skills/grill-me/SKILL.md` is a byte-identical mirror for DSH.
- Both are generated. Never edit them directly; run `node scripts/sync-skill.mjs`.
- `scripts/sync-skill.mjs` merges the upstream `grill-me` frontmatter with the upstream `grilling` body and forces `name: grill-me`.

The upstream files are read-only inputs. Do not fork or rewrite the skill body locally.

## Manifests

Keep these aligned on `name: grill-me`, `version: 0.1.0`, and the same description:

- `plugin.json` — Agent Plugins manifest, used by Codex.
- `.antigravity-plugin/plugin.json` — Antigravity manifest.
- `.claude-plugin/plugin.json` — Claude Code plugin.
- `.agents/plugins/marketplace.json` — Codex and Antigravity marketplace; the plugin source is `./`.
- `.claude-plugin/marketplace.json` — Claude Code marketplace; the plugin source is `./`.

Do not add per-client copies of the skill. The canonical `skills/` directory is the only plugin source; `.agents/skills/` exists only because DSH does not read plugin marketplaces.

## Validation

Before committing:

```bash
node --check scripts/sync-skill.mjs
node scripts/sync-skill.mjs --check
claude plugin validate --strict .
claude plugin validate --strict .claude-plugin/plugin.json
claude plugin validate --strict .claude-plugin/marketplace.json
claude plugin validate --strict skills
```

Also parse every JSON file, for example:

```bash
jq empty plugin.json .antigravity-plugin/plugin.json .claude-plugin/plugin.json .claude-plugin/marketplace.json .agents/plugins/marketplace.json
```

`agy` is not always installed; when it is, run `agy plugin validate --strict .`.

## Adding content

This repository intentionally ships one skill. Do not add another skill or component without an explicit request. If one is added later, keep one canonical source under `skills/` and add only per-platform manifests, not per-platform skill copies.

## Sync workflow

`.github/workflows/sync-skill.yml` runs daily and on `workflow_dispatch`. It regenerates the files and commits directly to `main` when the upstream content changed. Keep the workflow's commit paths limited to `skills` and `.agents/skills`.

## License

MIT. Preserve the upstream attribution in `LICENSE` and `THIRD_PARTY_NOTICES.md`.
