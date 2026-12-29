# 变更记录

本仓库同时维护两套独立版本号：Agent Plugin（`agent-skills`）与离线 CLI（`@koco-co/skills`）。

## 未发布（Unreleased）

- 同步 `.agents/skills/skills-curator/SKILL.md`、`skills/README.md` 与 `LICENSE` 的规范及第三方版权摘要，并在 `AGENTS.md` 注明 `agy plugin validate .` 对根 `AGENTS.md` 的预期警告。
- 精简 `cli.yml` 重复的构建/快照步骤，并在 `validate-skills.yml` 中增加离线扁平产物构建与校验；新增 `.gitattributes` 统一跨平台换行策略。
- 清理 `cli/src/tui/` 41 处未使用导入/类型、无效 `eslint-disable` 注释与多处未引用死代码，在 `cli/tsconfig.json` 开启 `noUnusedLocals` 与 `noUnusedParameters`，并收敛重复逻辑。
- 修复交互式 TUI `--force` 透传丢失、详细预览/帮助/结果滚动上限偏差、`promptConfirm` 在 `SIGINT` 下未触发 `AbortSignal` 可能挂起、`errorInfoFromUnknown` 直接读取全局 `SK_DEBUG`、冲突取消文案与实际行为不符、`self-update.ts` 对 `/npm/node_modules/` 的误判风险；统一 `cli/src/shared/tree.js` 报错文案为英文。
- `smoke-cli.mjs` 改为动态选取样本 Skill 并同步修复 `check_inventory.py`；加固 `ebook.py`、`convert.py`、`ensure_gh.sh` 与 `prepare_media.sh` 的异常处理、超时与兼容性。
- 补充 `errors.ts`、`style.ts`、`confirm.ts`、`commands/self-update.ts`、`ebook.py` 与 `convert.py` 单元测试，并新增仓库社区文件。

## 当前已发布基线

- **Plugin `0.7.0`**：收录 17 个受跟踪公开 Skill（含 4 个公开分组与 `ui-ux-pro-max-skill` 整包），详见 [`plugin.json`](plugin.json) 与 [`README.md`](README.md)。
- **CLI `0.3.0`**：`@koco-co/skills`（`sk` / `skill` / `skills`），详见 [`package.json`](package.json)。

> 更早的变更历史请通过 `git log` 查阅。
