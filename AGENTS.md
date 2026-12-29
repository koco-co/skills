# AGENTS.md

个人维护的 Agent Skills 合集。同一份 `skills/` 以两种形态分发：Agent Plugin（`agent-skills`）与离线 CLI（npm 包 `@koco-co/skills`，命令 `sk` / `skill` / `skills`）。

## 目录结构

```text
skills/<分组>/<name>/SKILL.md   Skill 唯一源
skills/private/                 仅本机使用，只跟踪 .gitkeep
sources.json                    上游来源登记
cli/src/、cli/test/             CLI 源码与测试（TypeScript，ESM）
scripts/                        同步、校验、构建脚本
plugin.json、.claude-plugin/    Plugin 清单
.agents/skills/                 本仓库开发用的 Skill，不分发
```

分组以实际目录和 `scripts/lib/sources.mjs` 中的声明为准。

## 环境与常用命令

需要 Node.js >= 22。

```bash
npm ci
npm run build          # 编译 CLI
npm run typecheck
npm test               # 构建、生成快照并运行测试
```

## 硬性规则

### Skill

- 目录最多两级，分组目录不放 `SKILL.md`。
- `name` 与目录名一致且全局唯一，`description` 非空。
- 不为不同客户端复制 Skill。

### 禁止手改

- `sources.json` 登记的上游目录（由同步脚本生成，保留原文）。
- `cli/dist/`、`cli/assets/`。
- `dist` 分支（由工作流生成，不得并入 `main`）。

### 安全

- `skills/private/` 下除 `.gitkeep` 外不得入库，禁止 `git add -f`；它也不得进入快照、npm 包或 Plugin。
- 不提交密钥、`.env`、缓存。
- 测试与校验使用临时 `HOME` 和临时目录，不写真实主目录。
- 未经用户明确要求，不修改 `~/.claude/`、`~/.gemini/`，不执行 `npm publish`。
- 引入第三方内容时记录来源与许可证：`THIRD_PARTY_NOTICES.md`、`LICENSES/`。

### 上游来源

- `sources.json` 的 `ref` 必须是已审查的完整 40 位小写 commit SHA，禁止分支名与标签。
- 更新上游时先审查旧、新提交之间的差异与许可证，再修改 `ref`，运行 `node scripts/sync-skills.mjs`，审阅镜像差异并补齐第三方声明，通过 PR 合并后发布。
- 工作流只做校验，不得自动向 `main` 推送同步内容或发布未经人工审查的产物。
- 工作流中的 `uses` 必须固定到完整 commit SHA，并保留可读版本注释；凭据不得拼进 URL。

### CLI 行为

- `--dry-run` 不写任何文件。
- 非交互或 `--json` 下的写操作须带 `--yes` 或 `--dry-run`；缺参直接报错，不挂起。
- 覆盖内容不同的同名目录须带 `--force`；不跟随符号链接。
- `--json` 时 stdout 只输出一个 JSON 对象。

## 版本

- Plugin 版本：`plugin.json`、`.claude-plugin/` 与 README 徽章保持一致。
- CLI 版本：`package.json` 与 `cli/src/version.ts` 保持一致，独立于 Plugin 版本。

## 提交

- Conventional Commits，标题用中文，例如 `feat(skills): 收录 xxx (Closes #N)`。
- 一次提交只做一件事。

## 完成标准

按改动范围执行，全部通过才算完成；未执行的项目须说明原因。

| 改动 | 校验 |
|---|---|
| 任意 | `node scripts/validate-repo.mjs` |
| `cli/`、`skills/` | `npm run typecheck`、`npm test` |
| 快照、打包 | `node scripts/sync-skills.mjs --assets`，再加 `--check` 复验；提交后运行 `node scripts/smoke-cli.mjs` |
| 扁平产物 | `node scripts/build-flat.mjs --out <仓库外目录>`，再运行 `node scripts/validate-flat.mjs <同一目录>` |
| Plugin 清单 | `claude plugin validate --strict .`；装有 `agy` 时运行 `agy plugin validate .`（根 `AGENTS.md` 被提示 `never loaded` 属预期，它是仓库协作规范而非插件规则，勿移至 `rules/`） |

改动 `skills/` 后，如需同步本机全局目录，请重新生成快照（`node scripts/sync-skills.mjs --assets`）后运行 CLI `sk install --global`（仅安装公开受跟踪 Skill；覆盖内容不同的同名目录须加 `--force`）。
