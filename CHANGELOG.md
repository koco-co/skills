# Changelog

This repository maintains two independent version lines: the Agent Plugin (`agent-skills`) and the offline CLI (`@koco-co/skills`).

## Unreleased

- `git-dev-workflow`: added Hook/signature non-bypass, stash and rebase fallbacks, PR-first/fork checks, attachment hosting restrictions, post-push CI checks and Flake Gate, verification and issue-closing keyword rules, issue exemption, `SKIP_GH_UPGRADE`, and worktree/submodule/LFS references.
- `repo-health-check`: expanded to the GitHub project layer (new dimensions 15–18 and `github_scan.sh`); added checks for agent instruction files, secrets in history, Actions/supply chain, swallowed errors, excessive mocking, dead-code cleanup order, and batch isolation.
- Rebuilt the primary English `README.md` and added `README.zh-CN.md`; aligned community files (`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, Issue/PR templates) and plugin/npm manifest metadata in English.
- Synced `.agents/skills/skills-curator/SKILL.md`, `skills/README.md`, `README.md`, `README.zh-CN.md`, and `cli/src/help.ts` (dynamic group wording, TUI `d`/`v` shortcuts, and `agy plugin validate .` note in `AGENTS.md`).
- Streamlined `cli.yml`, added offline flat-artifact validation, `timeout-minutes`, and `concurrency` to GitHub Actions workflows, and added `.gitattributes` for consistent cross-platform line endings.
- Cleaned up unused imports, 18 unreferenced dead functions, and 53 internal-only exports across `cli/src/`; enabled `noUnusedLocals` and `noUnusedParameters` in `cli/tsconfig.json`.
- Fixed interactive TUI `--force` propagation, scroll height limits, `promptConfirm` `SIGINT` cancellation, `SK_DEBUG` override handling, conflict cancel labels, and `self-update.ts` `/npm/node_modules/` detection; standardized `cli/src/shared/tree.js` errors to English.
- Updated `smoke-cli.mjs` to select sample skills dynamically; hardened `check_inventory.py`, `ebook.py`, `convert.py`, `ensure_gh.sh`, and `prepare_media.sh` (JSON validation, timeouts, UTF-8 stdout, and `README.zh-CN.md` coverage).
- Added unit tests for `errors.ts`, `style.ts`, `confirm.ts`, `commands/self-update.ts`, `FALLBACK_VERSION` sync, `ebook.py`, `convert.py`, `ensure_gh.sh`, and `prepare_media.sh`; fixed the stale skill-count assertion in `tui-pty.test.mjs`.

## Current Released Baseline

- **Plugin `0.7.0`**: 17 tracked public skills (4 public groups and the `ui-ux-pro-max-skill` bundle); see [`plugin.json`](plugin.json) and [`README.md`](README.md).
- **CLI `0.3.0`**: `@koco-co/skills` (`sk` / `skill` / `skills`); see [`package.json`](package.json).

> See `git log` for earlier history.
