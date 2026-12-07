# Agent Skills

由个人维护的 Agent Skills 合集，以单一 Agent Plugin 的形式分发。

收录的 Skill 分为两类：

- **上游同步**：在 `sources.json` 中登记来源，由 GitHub Actions 每日检查并同步更新。
- **本地自建**：暂无合适上游时自行编写，直接维护在 `skills/`。

## 已收录

当前收录五个 Skill：

| Skill | 来源 | 更新方式 |
| --- | --- | --- |
| [`grill-me`](skills/grill-me/SKILL.md) | 本地自建 | 直接维护 |
| [`git-dev-workflow`](skills/git-dev-workflow/SKILL.md) | 本地自建 | 直接维护 |
| [`repo-health-check`](skills/repo-health-check/SKILL.md) | 本地自建 | 直接维护 |
| [`grill-batch`](skills/grill-batch/SKILL.md) | [`mattpocock/skills`](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md) | 上游同步 |
| [`playwright-cli`](skills/playwright-cli/SKILL.md) | [`microsoft/playwright-cli`](https://github.com/microsoft/playwright-cli) | 上游同步 |

`grill-me` 采用一对一访谈，每次只提出一个问题，逐步厘清任务与设计决策，适合需要深入对齐的场景。

`git-dev-workflow` 覆盖 Issue 建单（查重、模板、大需求拆分）、遵循项目规范编码、真实本地验证、原子化提交推送与 Issue 回写关单的完整链路，内置 feature / bug / task 三套 Issue 模板，适合把一条代码变更需求端到端交付。

`repo-health-check` 面向整个仓库的周期性治理：先按 P0/P1/P2 风险分级输出体检清单，经确认后按死代码清理、重复逻辑封装、异常捕获、注释与 TODO、文案润色、文档配置、安全卫生等类别分批执行，每批验证并提交，适合清理长期累积的技术债。

`grill-batch` 按设计树批量提出当前可推进的问题，覆盖更深层次的设计决策，适合快速展开和系统性打磨。

`playwright-cli` 是 Microsoft 维护的浏览器自动化 CLI 配套 Skill，覆盖页面操作、测试运行、网络拦截、存储状态、trace 与视频录制，适合 coding agent 驱动浏览器并生成 Playwright 测试。使用前需安装 Node.js 20 或更高版本，并全局安装 `@playwright/cli`。

## 安装

### Claude Code

```text
/plugin marketplace add koco-co/skills
/plugin install agent-skills@skills
```

### Codex

```bash
codex plugin marketplace add koco-co/skills
codex plugin add agent-skills@skills
```

然后在 `~/.codex/config.toml` 或项目内的 `.codex/config.toml` 中启用：

```toml
[plugins."agent-skills@skills"]
enabled = true
```

### Antigravity

```bash
agy plugin install https://github.com/koco-co/skills
```

### DeepSeek Harness

DeepSeek Harness（DSH）会从 `<project>/.agents/skills` 读取项目级 Skill，也会从 `~/.agents/skills` 读取用户级 Skill。本仓库以 `skills/` 作为 Plugin 的正式 Skill 目录，并生成 `.agents/skills/` 作为 DSH 镜像。

将仓库克隆后作为 DSH 项目打开，所有 Skill 都会被自动发现。若希望安装到所有项目：

```bash
git clone https://github.com/koco-co/skills.git
mkdir -p ~/.agents/skills
cp -R .agents/skills/. ~/.agents/skills/
```

## 收录与同步

`sources.json` 仅登记需要自动跟踪的上游 Skill。自动同步不会主动发现新 Skill，收录范围由维护者决定。

```json
{
  "<skill-name>": {
    "repo": "owner/repo",
    "ref": "main",
    "frontmatter": "上游 frontmatter 文件路径",
    "body": "上游正文文件路径",
    "files": {
      "上游文件路径": "skills/<skill-name>/本地路径"
    }
  }
}
```

- `frontmatter` 可省略；省略时与 `body` 指向同一个文件。
- 生成后的 Skill 名称会统一为 `sources.json` 中的键名。
- `files` 可省略，用于同步 `agents/openai.yaml` 等附属文件。

本地同步：

```bash
node scripts/sync-skills.mjs
node scripts/sync-skills.mjs --check   # 生成文件或镜像过期时以非零状态退出
```

脚本会执行两步：

1. 根据 `sources.json` 拉取上游内容，写入 `skills/<name>/`。
2. 将 `skills/` 下的所有 Skill（包括自建 Skill）镜像至 `.agents/skills/`。

自建 Skill 无需登记到 `sources.json`，直接创建 `skills/<name>/SKILL.md` 即可；同步脚本与 GitHub Actions 会自动补齐 DSH 镜像。

## 收录标准

- 以实际使用为前提，而非单纯收集。
- 上游仍在维护，且许可证允许再分发。
- 不包含破坏性脚本、过度权限或来源不明的可执行内容。
- 没有合适上游时再自行编写，避免重复实现已有能力。

新增上游 Skill 时，请同时更新 `THIRD_PARTY_NOTICES.md` 中的来源与许可证信息；自建 Skill 按本仓库的 MIT License 分发。

## 目录结构

```text
.
├── plugin.json                       # Agent Plugins manifest（Codex）
├── .antigravity-plugin/plugin.json   # Antigravity manifest
├── .claude-plugin/
│   ├── plugin.json                   # Claude Code plugin
│   └── marketplace.json              # Claude Code marketplace
├── .agents/
│   ├── plugins/marketplace.json      # Codex + Antigravity marketplace
│   └── skills/                       # 生成的 DSH 镜像
├── sources.json                      # 上游 Skill 登记表
├── skills/                           # Plugin 的正式 Skill 目录
│   ├── git-dev-workflow/
│   │   └── templates/                # 内置 Issue 模板
│   ├── repo-health-check/
│   │   ├── references/               # 体检维度与报告模板
│   │   └── scripts/                  # 只读粗筛脚本
│   ├── grill-batch/
│   ├── grill-me/
│   └── playwright-cli/
│       └── references/               # 按需加载的详细参考
├── scripts/sync-skills.mjs
└── .github/workflows/sync-skills.yml
```

## License

本项目采用 MIT License。`grill-batch` 派生自 [`mattpocock/skills`](https://github.com/mattpocock/skills)，Copyright (c) 2026 Matt Pocock，依据 MIT License 使用；`grill-me`、`git-dev-workflow` 与 `repo-health-check` 为本地自建 Skill，同样按 MIT License 分发；`playwright-cli` 派生自 [`microsoft/playwright-cli`](https://github.com/microsoft/playwright-cli)，Copyright (c) Microsoft Corporation，依据 Apache License 2.0 使用。许可证原文保留在 `LICENSE`、`LICENSES/Apache-2.0.txt` 与 `THIRD_PARTY_NOTICES.md` 中，以保持法律效力。
