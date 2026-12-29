# 贡献指南

感谢关注并参与 `koco-co/skills`！本仓库的所有硬性约束、目录规范与完成标准以 [`AGENTS.md`](AGENTS.md) 为单一来源，本文仅概括协作流程。

## 开发环境

- Node.js >= 22
- 克隆仓库后运行 `npm ci`

## 改动类型与流程

1. **修复或增强 CLI / 脚本**：
   - 先阅读 [`AGENTS.md`](AGENTS.md) 中的硬性规则与 CLI 行为约定。
   - 提交前按影响范围运行 `node scripts/validate-repo.mjs`、`npm run typecheck`、`npm test`；涉及打包或扁平产物时补跑 `node scripts/smoke-cli.mjs` 与 `build-flat` / `validate-flat`。
2. **新增或修改本地 Skill**：
   - 保持 `skills/<公开分组>/<name>/SKILL.md` 两级结构，`name` 与目录名一致且全局唯一，`description` 非空。
   - 同步更新 `README.md`、`skills/README.md`，并运行 `node scripts/sync-manifests.mjs` 更新 Plugin 清单。
3. **更新上游同步 Skill**：
   - 请勿直接修改 `sources.json` 登记的上游镜像目录；如需改动正文，请向对应上游仓库提 PR。
   - 更新锁定时必须先审查新旧 commit 差异与许可证，仅填写完整 40 位小写 commit SHA 到 `sources.json`，再运行 `node scripts/sync-skills.mjs` 并补齐 `THIRD_PARTY_NOTICES.md`、`LICENSES/` 与 `LICENSE`。
4. **私有 Skill**：
   - `skills/private/` 仅供本机使用，严禁提交除 `.gitkeep` 外的任何文件。

## 提交与 Pull Request

- 遵循 Conventional Commits，标题使用中文（例如 `fix(cli): 修复 xxx`、`docs: 更新 xxx`）。
- 一次提交只做一件事，PR 描述中附真实本地验证命令与结果。
- 涉及安全问题请勿在公开 Issue 中披露细节，参见 [`SECURITY.md`](SECURITY.md)。
