# 各平台 Plugin 官方文档

只存链接，用到时在线查阅当前版本。链接失效时到该厂商官网重新查找并更新本表。
最后核对：2026-12-29。

| 平台 | 官方入口 |
|---|---|
| DeepSeek Harness (dsh) | https://github.com/deepseek-ai/deepseek-harness ・ https://deepseek-harness.github.io/deepseek-harness/develop/basic/ |
| Claude Code | https://code.claude.com/docs/en/plugins ・ https://code.claude.com/docs/en/plugins/marketplace-reference |
| Codex | https://developers.openai.com/codex/plugins/build |
| Antigravity | https://antigravity.google/docs/plugins |
| Agent Plugins 规范（根 `plugin.json`） | 以 `plugin.json` 中的 `$schema` 地址为准 |
| Agent Skills 规范（`SKILL.md`） | https://agentskills.io |

适配新平台时：读官方文档 → 确认它能否直接用现有的 `plugin.json`、`dist` 分支或 `.claude-plugin/` → 只有不能时才加新清单，不复制 Skill 文件 → 用该平台的校验命令实测。
