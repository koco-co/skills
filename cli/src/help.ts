import type { CommandName } from './args.js';
import { CLI_NAME, CLI_VERSION } from './version.js';

export const BANNER_LINES = [
  '   ____  _  _____ _     _     ____',
  "  / ___|| |/ /_ _| |   | |   / ___|",
  "  \\___ \\| ' / | || |   | |   \\___ \\",
  '   ___) | . \\ | || |___| |___ ___) |',
  '  |____/|_|\\_\\___|_____|_____|____/',
];

export const MENU_ITEMS = [
  { key: '1', id: 'install', label: '安装 Skill', description: '安装到项目或全局' },
  { key: '2', id: 'uninstall', label: '卸载 Skill', description: '删除已安装的 Skill' },
  { key: '3', id: 'update', label: '更新 Skill', description: '用内置版本刷新' },
  { key: '4', id: 'installed', label: '查看已安装', description: '按位置查看' },
  { key: '5', id: 'help', label: '帮助', description: '' },
  { key: '6', id: 'version', label: '版本', description: '' },
  { key: '0', id: 'exit', label: '退出', description: '' },
] as const;

export const HELP_TOPICS = ['install', 'uninstall', 'update', 'list', 'help', 'version'] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

export function rootHelp(): string {
  return [
    `${CLI_NAME} v${CLI_VERSION} — Agent Skills 离线安装与同步工具`,
    '',
    '用法:',
    '  sk                                   进入交互界面 (TUI)',
    '  sk install   [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk update    [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk update    --self [--yes] [--dry-run] [--json]',
    '  sk list      [-g] [--group <name>...] [--installed] [--json]',
    '  sk help      [command]',
    '  sk version',
    '',
    '命令别名: sk、skill、skills 等价（例如 `npx @koco-co/skills install --yes`）。',
    '',
    '全局选项:',
    '  -h, --help      显示帮助（可配合命令使用，如 `sk install --help`）',
    '  -v, --version   显示版本',
    '  --no-color      禁用颜色输出（同样尊重 NO_COLOR 环境变量）',
    '',
    'Agent:',
    '  universal, codex, cursor, gemini, opencode, claude',
    '  兼容型 agent（codex/cursor/gemini/opencode）只写入 .agents/skills；claude 写入 .agents/skills 与 .claude/skills。',
    '',
    '写命令选项:',
    '  -g, --global    使用全局目录（默认使用当前目录作为项目根，不向上查找 Git 根）',
    '  --group <name>  仅处理指定分组内的 Skill，可重复；与 --skill 同传时取并集',
    '  --skill <name>  仅处理指定 Skill，可重复（非交互卸载须指定 --skill 或 --group）',
    '  --force         覆盖内容不一致的目标；无效目标（符号链接/非目录/缺 SKILL.md）始终不可覆盖',
    '  --yes           非交互执行，跳过选择与确认使用默认值',
    '  --dry-run       只输出计划，不写入磁盘',
    '  --json          输出单个 JSON 对象到 stdout；写命令须同时带 --yes 或 --dry-run',
    '',
    '退出码:',
    '  0 成功或无事可做    1 执行失败（含部分失败）    2 参数或用法错误',
    '  3 存在未处理的冲突  130 用户中断',
    '',
    '运行 `sk help <command>` 查看命令详情；直接运行 `sk`（交互终端）进入 TUI。',
  ].join('\n');
}

const INSTALL_HELP = `sk install — 安装 Skill

用法:
  sk install [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]

说明:
  将内置快照中的 Skill 安装到当前项目（默认）或全局（-g）。
  agent 可省略：交互模式下多选；--yes 且未指定 agent 时只写 universal 的 .agents/skills。
  claude 在交互模式下仅当当前作用域检测到 .claude/ 时默认勾选；指定 claude 会同时写
  .agents/skills 与 .claude/skills。兼容型 agent（codex/cursor/gemini/opencode）只写 .agents/skills，
  由各自的客户端读取。

选项:
  -g, --global        安装到全局目录（$HOME 下对应目录）
  --group <name>      仅安装指定分组内的 Skill，可重复（与 --skill 取并集）
  --skill <name>      仅安装指定 Skill，可重复
  --force             覆盖内容不一致 (differs) 的已安装目录；invalid 目标仍拒绝
  --yes               非交互执行，跳过选择与确认
  --dry-run           只输出计划与预检结果，不写入磁盘（不创建目录）
  --json              仅输出单个 JSON 对象到 stdout；须同时带 --yes 或 --dry-run
  --no-color          禁用颜色

行为:
  missing   安装
  same      自动跳过（幂等，退出码 0）
  differs   交互覆盖/跳过/取消；非交互默认冲突（退出码 3），加 --force 覆盖
  invalid   符号链接、普通文件或缺少可解析 SKILL.md：不可覆盖，只能跳过/取消

示例:
  sk install                                # 交互安装（项目）
  sk install claude --yes                   # 写 .agents 与 .claude
  sk install -g codex --yes                 # 全局安装，仅写 ~/.agents/skills
  sk install --group develop --yes
  sk install --skill git-dev-workflow --yes
  sk install --dry-run --json
  npx @koco-co/skills install --yes         # 免全局安装直接运行`;

const UNINSTALL_HELP = `sk uninstall — 卸载 Skill

用法:
  sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]

说明:
  只删除目录名与 SKILL.md frontmatter name 都与内置快照匹配的目录；不跟随符号链接，
  不删除 skills/ 父目录。默认处理项目级，-g 处理全局级。
  省略 agent 时处理该作用域所有已安装位置；指定 claude 只删除 .claude/skills；
  指定 codex 只删除 .agents/skills；指定 cursor/gemini/opencode 会删除 .agents/skills
  并同步清理其对应的历史自有目录（.cursor/skills、.gemini/skills、.opencode/skills），
  可能影响其他共享 .agents 的 agent，命令会给出提示。
  非交互模式必须用 --skill 或 --group 指定要卸载的 Skill。

选项:
  -g, --global        仅处理全局目录
  --group <name>      要卸载的分组，可重复（与 --skill 取并集）
  --skill <name>      要卸载的 Skill，可重复（与 --group 至少指定其一）
  --force             允许删除内容不一致 (differs) 的目录（可能包含本地修改或同名第三方 Skill）
  --yes               非交互执行，跳过选择与确认
  --dry-run           只输出计划与预检结果，不写入磁盘
  --json              仅输出单个 JSON 对象到 stdout；须同时带 --yes 或 --dry-run
  --no-color          禁用颜色

行为:
  内容不一致时：交互模式会标记并二次确认；非交互模式跳过并报错（退出码 3），需 --force。
  无效目录（符号链接/非目录/缺 SKILL.md）不会删除，报错退出码 3。

示例:
  sk uninstall --skill git-dev-workflow --yes
  sk uninstall claude --skill git-dev-workflow --dry-run --json
  sk uninstall -g --skill git-dev-workflow --force --yes`;

const UPDATE_HELP = `sk update — 更新已安装 Skill / 自更新 CLI

用法:
  sk update [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
  sk update --self [--yes] [--dry-run] [--json]

说明:
  用内置快照刷新已安装的 Skill，不联网。只列出并更新与内置版本不一致 (differs) 的项，
  默认全选；更新会覆盖本地修改（显示每项新增/修改/删除文件数并要求确认）。
  --yes 作用于该作用域中该 Skill 的全部已安装位置。快照中已移除的 Skill 不会被自动删除。
  update 只处理本仓库的 Skill，不会删除或覆盖同名第三方 Skill（无效目标会被跳过/报错）。

  --self 按当前安装方式升级 CLI（npm 全局安装 / pnpm 全局 / 本地依赖 / npx 等）。
  通过 npx 临时运行或无法判断安装方式时，只打印升级命令，不执行安装。
  --self 不能与 agent、--skill、-g 同时使用。

选项:
  -g, --global        更新全局目录
  --group <name>      仅更新指定分组内的 Skill，可重复（与 --skill 取并集）
  --skill <name>      仅更新指定 Skill，可重复
  --force             为与 install/uninstall 保持参数对称而保留；update 在确认或带 --yes 后本就会覆盖差异目标（始终跳过无效目标）
  --yes               非交互执行，跳过选择与确认
  --dry-run           只输出计划/升级命令，不写入磁盘或执行升级
  --json              仅输出单个 JSON 对象到 stdout；须同时带 --yes 或 --dry-run
  --self              升级 CLI 自身
  --no-color          禁用颜色

示例:
  sk update                                 # 交互选择要更新的 Skill
  sk update claude --skill git-dev-workflow --yes
  sk update -g --yes
  sk update --self --dry-run
  sk update --self --yes`;

const LIST_HELP = `sk list — 查看内置与已安装 Skill

用法:
  sk list [-g] [--group <name>...] [--installed] [--json]

说明:
  按 group 展示内置 Skill 及其在各位置的当前状态；--installed 只显示已安装的项。
  默认查看项目级，-g 查看全局级。

选项:
  -g, --global      查看全局位置
  --group <name>    仅查看指定分组，可重复
  --installed       只显示已安装的 Skill
  --json            输出单个 JSON 对象到 stdout

示例:
  sk list
  sk list --group develop
  sk list --installed
  sk list -g --json`;

const HELP_HELP = `sk help — 显示帮助

用法:
  sk help [command]

命令:
  install、uninstall、update、list、help、version

示例:
  sk help install
  sk install --help`;

const VERSION_HELP = `sk version — 显示版本信息

用法:
  sk version

显示 CLI 版本、内置快照 commit 与生成时间、Skill 数量及当前 Node 版本。`;

const HELP_BY_COMMAND: Record<HelpTopic, string> = {
  install: INSTALL_HELP,
  uninstall: UNINSTALL_HELP,
  update: UPDATE_HELP,
  list: LIST_HELP,
  help: HELP_HELP,
  version: VERSION_HELP,
};

export function isHelpTopic(value: string): value is HelpTopic {
  return (HELP_TOPICS as readonly string[]).includes(value);
}

/** Help text for a command (or root when command is null). */
export function helpFor(command: CommandName | null): string {
  if (command === null) return rootHelp();
  if (command === 'help') return HELP_HELP;
  if (command === 'version') return VERSION_HELP;
  return HELP_BY_COMMAND[command];
}
