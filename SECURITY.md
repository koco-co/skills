# 安全策略

## 报告安全漏洞

如发现安全漏洞（例如路径穿越、命令注入、凭据泄露、恶意上游变更或打包夹带敏感文件），请**不要**创建公开 Issue。

请通过 GitHub Security Advisories 私密提交报告：

- https://github.com/koco-co/skills/security/advisories/new

报告中尽量包含：

- 受影响的路径、版本或 commit；
- 复现步骤或最小验证用例；
- 潜在影响与修复建议（如有）。

## 安全边界说明

- **第三方 Skill 脚本**：同步、校验、CLI 与 CI 不会执行任何 Skill 内置脚本。部分上游 Skill（如 `ui-ux-pro-max-skill/design`）在用户主动调用时可能读取环境变量或访问外部 API，使用前请先阅读对应 `SKILL.md`。
- **上游来源锁定**：`sources.json` 的 `ref` 固定为已审查的完整 40 位小写 commit SHA，CI 只做校验、不自动拉取可变分支或向 `main` 推送。
- **本机私有内容**：`skills/private/` 下仅跟踪 `.gitkeep`，不会进入 CLI 快照、npm 包、`dist` 分支或 Plugin 清单。
- **依赖安全**：CLI 运行时仅依赖 `picocolors`。若需核查上游依赖漏洞，请使用官方源运行 `npm audit --registry=https://registry.npmjs.org`。
