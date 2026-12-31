> **This directory is a flattened plugin artifact generated automatically from `main`** for Agent Plugins clients that only discover `skills/<name>/SKILL.md`.
> Do not edit files here directly. For source, issues, and contribution docs, see the [`main` branch](https://github.com/koco-co/skills).

---

<p align="center">
  <img src="https://raw.githubusercontent.com/koco-co/skills/main/assets/icon.png" width="96" height="96" alt="Agent Skills" />
</p>

<h1 align="center">Agent Skills</h1>

<p align="center">
  A curated collection of Agent Skills distributed as both an <strong>Agent Plugin</strong> (<code>agent-skills</code>) and an <strong>offline CLI</strong> (<code>@koco-co/skills</code>).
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
  <strong>English</strong> | <a href="README.zh-CN.md">简体中文</a>
</p>

The CLI bundles a read-only snapshot of all **17 tracked skills**, so you can install, update, and uninstall them without cloning the repository or going online (except for `sk update --self`).

## Skills Included

Tracked skills follow a two-level `skills/<group-or-bundle>/<skill>/` layout:

| Directory | Purpose | Skills | Source |
| --- | --- | --- | --- |
| `skills/develop/` | Coding, review, and browser testing | `git-dev-workflow`, `repo-health-check`, `playwright-cli` | First two local; `playwright-cli` upstream-synced |
| `skills/docs/` | Document processing and diagrams | `markitdown`, `archify`, `kaf-ebook` | `markitdown` & `kaf-ebook` local; `archify` upstream-synced |
| `skills/plan/` | Clarifying ideas before building | `grill-me`, `grill-batch` | `grill-me` local; `grill-batch` upstream-synced |
| `skills/agent/` | Extending and delegating to AI agents | `skill-creator`, `gemini-app` | `skill-creator` upstream-synced; `gemini-app` bundled third-party |
| `skills/ui-ux-pro-max-skill/` | Design and UI/UX bundle (kept intact) | `ui-ux-pro-max`, `design`, `design-system`, `ui-styling`, `banner-design`, `brand`, `slides` | Upstream bundle (`nextlevelbuilder/ui-ux-pro-max-skill`) |

- Full group index (Chinese): [`skills/README.md`](skills/README.md).
- `skills/private/` is local-only: only `skills/private/.gitkeep` is tracked; everything else is gitignored and excluded from the CLI snapshot, npm package, `dist` branch, and plugin manifests.

> **Before you use**
> - **External APIs**: Some scripts inside `ui-ux-pro-max-skill/design` read API keys (e.g. `~/.claude/.env`) and call third-party services when you invoke them. Read the corresponding `SKILL.md` first. Sync, validation, CLI, and CI never execute skill scripts or install runtime dependencies.
> - **Name collisions**: Generic names like `design`, `brand`, or `slides` may already exist in your target directory. Preview with `sk install --dry-run`; the CLI refuses to overwrite differing directories unless you pass `--force`.
> - **Bundled fonts**: All 54 TTF files in `ui-styling/canvas-fonts/` are licensed under SIL OFL 1.1. `IBMPlexSerif` and `InstrumentSerif` lack standalone `*-OFL.txt` files upstream; their embedded metadata has been verified and recorded in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) (full text in [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)).

## Quick Start

### Option 1: Offline CLI (Recommended)

Requires **Node.js >= 22** (macOS, Linux, Windows).

```bash
# Run the interactive TUI without installing
npx @koco-co/skills

# Or install globally
npm install -g @koco-co/skills
sk
```

> `@koco-co/skills` is published to npm manually by the maintainer. If a version is not yet on your registry, use one of the options below.

### Option 2: Claude Code Plugin Marketplace

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

`.claude-plugin/plugin.json` declares the four public groups and the upstream bundle, exposing all 17 tracked skills.

### Option 3: Agent Plugins (`dist` Branch)

For clients that only discover flat `skills/<name>/SKILL.md` directories, install from the auto-generated [`dist`](https://github.com/koco-co/skills/tree/dist) branch. CI rebuilds and publishes `dist` from reviewed changes merged into `main`.

### Option 4: Build from Source

```bash
git clone https://github.com/koco-co/skills.git
cd skills
npm ci
npm run build
node scripts/sync-skills.mjs --assets
node cli/dist/cli.js install --global --yes
```

Local installation is handled solely by the CLI (`skills/private/` is never copied).

## CLI Usage

The command aliases `sk`, `skill`, and `skills` point to the same entry point (`sk` is recommended):

```text
sk                                      Launch interactive TUI
sk install   [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
sk update    --self [--yes] [--dry-run] [--json]
sk list      [-g] [--group <name>...] [--installed] [--json]
sk help      [command]
sk version

Global flags: -h/--help  -v/--version  --no-color
```

```bash
sk list                              # List bundled skills and project install status
sk list -g --installed --json        # List globally installed skills as JSON
sk install --yes                     # Install all skills into ./.agents/skills/
sk install --dry-run                 # Preview plan without writing files
sk install claude -g --yes --skill kaf-ebook
sk list --group develop              # Filter by group
sk install --group plan --yes        # Install a group (unions with --skill)
sk uninstall --skill kaf-ebook --yes # Non-interactive uninstall requires --skill or --group
sk update --yes                      # Refresh differing installed skills from snapshot
sk update --self --yes               # Upgrade the CLI itself
```

### Target Scopes & Agent Directories

By default, commands target the **current working directory** (not the Git root). Pass `-g/--global` to target `$HOME`. If `cwd === $HOME` without `-g`, the CLI warns about the overlap.

| Agent | Project Directory | Global Directory | Reads `.agents` | `install` Writes |
| --- | --- | --- | --- | --- |
| `universal` | `.agents/skills/` | `~/.agents/skills/` | Yes | `.agents/skills/` |
| `codex` | `.agents/skills/` | `~/.agents/skills/` | Yes | `.agents/skills/` |
| `cursor` | `.cursor/skills/` | `~/.cursor/skills/` | Yes | `.agents/skills/` |
| `gemini` | `.gemini/skills/` | `~/.gemini/skills/` | Yes | `.agents/skills/` |
| `opencode` | `.opencode/skills/` | `$XDG_CONFIG_HOME/opencode/skills/` (default `~/.config/opencode/skills/`) | Yes | `.agents/skills/` |
| `claude` | `.claude/skills/` | `~/.claude/skills/` | No | `.agents/skills/` + `.claude/skills/` |

<details>
<summary><strong>CLI behavior, exit codes & TUI shortcuts</strong></summary>

- **Install & uninstall rules**: `codex`, `cursor`, `gemini`, and `opencode` read `.agents/skills/`, avoiding duplicate copies. With `--yes` and no agent specified, `install` writes only `.agents/skills/`. On `uninstall`, omitting agents removes all installed locations in scope; `claude` removes `.claude/skills/` only; `codex` removes `.agents/skills/` only; `cursor`, `gemini`, and `opencode` remove `.agents/skills/` and their legacy directory.
- **Stateless checks**: Status is computed from `SKILL.md` (`missing`, `same`, `differs`, `invalid`). `same` is skipped; `differs` fails in non-interactive mode (exit code `3`) unless `--force` is passed; `invalid` entries (symlinks, regular files, unreadable `SKILL.md`) are never overwritten, even with `--force`.
- **Updates**: `update` refreshes only `differs` items offline and does not remove skills dropped from the snapshot (`--force` is accepted for flag symmetry). `update --self` cannot be combined with agent names, `--skill`, or `-g`; under `npx` or unknown install methods it prints the upgrade command instead.
- **Reliability & exit codes**: Preflights before writing, swaps via temp dir + backup, retries transient FS errors up to 3 times, and restores backups on interrupt. Exit codes: `0` success/no-op, `1` failure, `2` invalid arguments, `3` conflict, `130` interrupted.
- **Non-interactive & JSON**: With `--json`, stdout contains a single JSON object and diagnostics go to stderr. Write commands require `--yes` or `--dry-run` in non-interactive or `--json` mode.
- **TUI shortcuts**: `↑`/`↓` (`k`/`j`) move, `Space` toggle, `a` select all, `n` clear, `d` toggle full description drawer, `/` filter (`Esc` clears filter), `Enter` confirm (`y` to confirm preview, `v` to toggle detail), `q`/`Esc` back, `Ctrl+C` quit (`130`). Non-TTY `sk` with no args prints help and exits `2`. Widths under 60 columns hide the ASCII banner. Supports `--no-color` and `NO_COLOR`.

</details>

<details>
<summary><strong>Command name collision troubleshooting</strong></summary>

`skill` (Linux procps `/usr/bin/skill`), `skills` (same-named npm package), and `sk` (skim) may collide with existing binaries on your `PATH`. Prefer `sk` and inspect resolution with:

```bash
type -a sk skill skills
npm config get prefix
echo "$PATH"
```

- On global install `EEXIST`, **do not pass `--force`** to overwrite system tools. Reorder `PATH`, configure a separate npm prefix, or use `npx @koco-co/skills`.
- On Windows, if PowerShell blocks the `.ps1` shim, locate the binary with `where sk` in `cmd`.

</details>

## Development & Maintenance

<details>
<summary><strong>Common commands & upstream workflow</strong></summary>

```bash
npm ci
npm run typecheck
npm test                                       # Build CLI, generate snapshot, run unit/integration/PTY tests
node scripts/validate-repo.mjs                 # Check layout, frontmatter, and manifest consistency
node scripts/sync-skills.mjs --check           # Verify pinned upstream SHAs match mirrors (online)
node scripts/sync-skills.mjs --assets --check  # Verify CLI snapshot matches tracked skills
node scripts/build-flat.mjs --out /tmp/agent-skills-flat
node scripts/validate-flat.mjs /tmp/agent-skills-flat
node scripts/smoke-cli.mjs                     # Pack tarball and run isolated CLI smoke tests
```

- Upstream entries in `sources.json` must pin a reviewed full 40-character lowercase commit SHA. CI (`validate-skills.yml`) is read-only and never pulls mutable branches or pushes to `main`; `publish-flat.yml` deploys `dist` only from reviewed merges into `main`.
- `cli/assets/` and `cli/dist/` are generated locally and gitignored.
- `build-flat --out` writes outside the repository, replaces the target atomically, refuses unrecognized non-empty directories without `--force` (back up before using `--force`), and requires running `validate-flat.mjs` afterwards.
- Full repository rules and release conventions live in [`AGENTS.md`](AGENTS.md) (Chinese) and [`CONTRIBUTING.md`](CONTRIBUTING.md).

</details>

## Documentation

- [Contributing Guide](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security Policy](SECURITY.md)
- [Changelog](CHANGELOG.md) · [Skills Index (中文)](skills/README.md) · [Repository Rules (中文)](AGENTS.md)

## License

Released under the [MIT License](LICENSE). Third-party skill attributions, sources, and copyright notices are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), with full license texts preserved in [`LICENSES/`](LICENSES) and inside mirrored skill directories. Both the npm tarball and the `dist` branch include `LICENSE`, `LICENSES/`, and `THIRD_PARTY_NOTICES.md`.
