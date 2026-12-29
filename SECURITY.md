# Security Policy

## Supported Versions

Security fixes are applied to the current maintained release lines on `main`:

| Component | Supported Version |
| --- | --- |
| Agent Plugin (`agent-skills`) | `0.7.x` |
| Offline CLI (`@koco-co/skills`) | `0.3.x` |

## Reporting a Vulnerability

If you discover a security vulnerability (such as path traversal, command injection, credential exposure, malicious upstream changes, or accidental inclusion of sensitive files in packaged outputs), please **do not** open a public issue.

Submit a private report through GitHub Security Advisories:

- <https://github.com/koco-co/skills/security/advisories/new>

Please include as much of the following as possible:

- Affected paths, versions, or commit SHA
- Reproduction steps or a minimal proof of concept
- Potential impact and suggested remediation (if any)

## Security Boundaries

- **Third-party skill scripts**: Sync, validation, CLI, and CI never execute skill scripts and do not install Python/Node runtime dependencies on your behalf. Some upstream skills (such as `ui-ux-pro-max-skill/design`) may read environment variables or call external APIs when invoked by the user; read the corresponding `SKILL.md` before use.
- **Pinned upstream sources**: Every `ref` in `sources.json` must be a reviewed full 40-character lowercase commit SHA. CI runs read-only checks and never pulls mutable branches or pushes to `main`.
- **Local private skills**: Only `.gitkeep` is tracked under `skills/private/`. Private skills are excluded from the CLI snapshot, npm package, `dist` branch, and plugin manifests.
- **Dependency footprint**: The CLI has a single runtime dependency (`picocolors`). To audit dependencies against the official npm registry, run `npm audit --registry=https://registry.npmjs.org`.
