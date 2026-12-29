# Contributing Guide

Thanks for your interest in contributing to `koco-co/skills`! The single source of truth for repository rules, directory conventions, and completion criteria is [`AGENTS.md`](AGENTS.md) (in Chinese). This guide summarizes the day-to-day workflow.

## Development Setup

- Node.js >= 22
- Clone the repository and run `npm ci`

## Contribution Workflows

1. **CLI or script fixes and enhancements**
   - Review the hard rules and CLI behavior conventions in [`AGENTS.md`](AGENTS.md) first.
   - Before committing, run the checks matching your scope: `node scripts/validate-repo.mjs`, `npm run typecheck`, and `npm test`. When packaging or flat output logic is affected, also run `node scripts/smoke-cli.mjs` and `build-flat` / `validate-flat`.
2. **Adding or updating local skills**
   - Keep the two-level `skills/<public-group>/<name>/SKILL.md` layout. `name` must match the directory name and be globally unique, with a non-empty `description`.
   - Update `README.md`, `README.zh-CN.md`, and `skills/README.md`, then run `node scripts/sync-manifests.mjs` to refresh the plugin manifests.
3. **Updating upstream-synced skills**
   - Do not edit mirrored directories listed in `sources.json` directly; submit content changes to the corresponding upstream repository instead.
   - When bumping an upstream pin, review the diff and license between the old and new commits first, record only the full 40-character lowercase commit SHA in `sources.json`, run `node scripts/sync-skills.mjs`, and update `THIRD_PARTY_NOTICES.md` and `LICENSES/` as needed.
4. **Private skills**
   - `skills/private/` is for local use only. Never commit any file in it other than `.gitkeep`.

## Commits and Pull Requests

- Follow Conventional Commits with Chinese titles by default (aligned with [`AGENTS.md`](AGENTS.md), e.g., `fix(cli): 修复 xxx`, `docs: 更新 xxx`).
- Keep each commit focused on a single concern, and include the actual local verification commands and results in your PR description.
- Do not disclose security vulnerabilities in public issues. See [`SECURITY.md`](SECURITY.md).
