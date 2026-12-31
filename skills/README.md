# Skills 目录索引

本目录采用 `skills/<分组或整包>/<skill>/` 两级结构。根目录仅保留分组/整包目录与本索引文件；每个 Skill 的唯一正式来源为其目录下的 `SKILL.md`。

> `private/` 仅本机使用：目录本身通过 `private/.gitkeep` 纳入版本控制，其他内容全部被 `.gitignore` 忽略；私有 Skill 不计入受跟踪 Skill，不进入 CLI 快照、npm 包、`dist` 或 Plugin。本机安装统一由 CLI 完成，不会自动复制 `skills/private/`。

## 分组与收录（17 个受跟踪 Skill）

### `develop/`（写代码、测代码）

| Skill | 来源 | 说明 |
| --- | --- | --- |
| `git-dev-workflow` | 本地维护 | 通用 Git 端到端研发工作流（建单 → 编码 → 验证 → 提交推送 → 回写关单） |
| `repo-health-check` | 本地维护 | 代码仓库与 GitHub 项目的系统性体检、分级治理与技术债清理 |
| `playwright-cli` | 上游同步（`microsoft/playwright-cli`） | 浏览器自动化与端到端测试 CLI |

### `docs/`（内容与文档的处理、呈现）

| Skill | 来源 | 说明 |
| --- | --- | --- |
| `markitdown` | 本地维护 | 用 Microsoft MarkItDown 将非 Markdown 本地文档解析为 Markdown |
| `archify` | 上游同步（`tt-a1i/archify`） | 交互式架构/流程/时序/ERD 等 10 类图与代码分析（仅收录核心 `archify`，未含 `archify-pr`） |
| `kaf-ebook` | 本地维护 | 中文 TXT/EPUB 电子书整理、查缺章、排版纠错与转换 |

### `plan/`（动手前把想法问清楚）

| Skill | 来源 | 说明 |
| --- | --- | --- |
| `grill-me` | 本地维护 | 逐问逐答对齐需求与设计决策 |
| `grill-batch` | 上游同步（`mattpocock/skills`） | 批量追问并收敛方案细节 |

### `agent/`（扩展和调度 AI 代理）

| Skill | 来源 | 说明 |
| --- | --- | --- |
| `skill-creator` | 上游同步（`anthropics/skills`） | 创建、迭代与评测 Agent Skill |
| `gemini-app` | 随仓分发第三方 | 将编码/调研任务派发至 macOS Gemini 桌面版后台执行 |

### `ui-ux-pro-max-skill/`（上游整包，`nextlevelbuilder/ui-ux-pro-max-skill`）

| Skill | 说明 |
| --- | --- |
| `banner-design` | 社媒、广告、网站 Hero 与印刷横幅设计 |
| `brand` | 品牌视觉识别、文案规范与资产一致性 |
| `design` | 综合设计能力（Logo、CIP、图标、社媒图与演示稿；含外部 API 脚本，用前请阅读 `SKILL.md`） |
| `design-system` | 三层 Design Token 架构、组件规范与幻灯片系统 |
| `slides` | HTML + Chart.js 演示文稿生成 |
| `ui-styling` | 基于 shadcn/ui、Tailwind CSS 与 Canvas 的界面与视觉设计 |
| `ui-ux-pro-max` | Web/移动端/桌面端 UI/UX 设计知识库与实践指南 |

## 使用与维护

- `private/` 下仅 `.gitkeep` 受跟踪；其他文件仅存在于本机，禁止使用 `git add -f` 纳入版本控制。
- 按组操作 CLI：`sk list --group develop`、`sk install --group plan --yes`、`sk uninstall --group ... --yes`（支持重复传入 `--group`，并与 `--skill` 取并集）。
- 上游同步目录（`sources.json` 登记项）请勿手动修改；当前公开分组为 `develop`、`docs`、`plan`、`agent`，分组动态扩展与调整规则见仓库根目录 [`AGENTS.md`](../AGENTS.md) 与 [`README.md`](../README.md)。
- 本文件仅供仓库浏览使用，不打进 CLI 内置快照（`cli/assets/skills/`）或 `dist` 扁平产物。
