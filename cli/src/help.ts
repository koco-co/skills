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
  { key: '1', id: 'install', label: 'Install skills', description: 'Install to project or global' },
  { key: '2', id: 'uninstall', label: 'Uninstall skills', description: 'Remove installed skills' },
  { key: '3', id: 'update', label: 'Update skills', description: 'Refresh from built-in snapshot' },
  { key: '4', id: 'installed', label: 'List installed', description: 'View status by location' },
  { key: '5', id: 'help', label: 'Help', description: '' },
  { key: '6', id: 'version', label: 'Version', description: '' },
  { key: '0', id: 'exit', label: 'Quit', description: '' },
] as const;

export const HELP_TOPICS = ['install', 'uninstall', 'update', 'list', 'help', 'version'] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

export const TUI_SHORTCUTS: readonly string[] = [
  'Shortcuts:',
  '  ↑/↓ or k/j     Move cursor (wraps around menus and lists)',
  '  Space          Toggle item (group header toggles entire group; [*] is locked)',
  '  a / n          Select all / none (locked items unchanged)',
  '  d              Toggle full description drawer (skill lists)',
  '  v              Toggle detailed view (install / update preview)',
  '  /              Filter list (letters do not trigger shortcuts; Esc clears)',
  '  Enter          Confirm / next / install from list',
  '  q / Esc        Go back (exits on main menu)',
  '  Ctrl+C         Cancel and exit (code 130)',
  '  Tab            Uninstall / update / list: switch project / global',
  '  1-6 / 0        Jump directly to a main menu item',
  '  Q              Quit from main menu or result screen',
  'Install flow:   scope -> skills -> agents -> preview -> conflicts -> execute -> result',
  'Uninstall flow: scope -> skills -> locations -> preview -> conflicts -> execute -> result',
  'Update flow:    scope -> differing skills -> preview -> execute -> result',
  'Note: non-interactive / --json writes require --yes or --dry-run.',
  'Note: differing targets require --force non-interactively; invalid targets are never overwritten.',
  'Note: running via npx prints upgrade commands only for `sk update --self`.',
  'Note: Windows Terminal / PowerShell supported; set NO_COLOR=1 or --no-color to disable colors.',
];

export function rootHelp(): string {
  return [
    `${CLI_NAME} v${CLI_VERSION} — Offline installer and manager for Agent Skills`,
    '',
    'Usage:',
    '  sk                                   Launch interactive TUI',
    '  sk install   [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk update    [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]',
    '  sk update    --self [--yes] [--dry-run] [--json]',
    '  sk list      [-g] [--group <name>...] [--installed] [--json]',
    '  sk help      [command]',
    '  sk version',
    '',
    'Aliases: sk, skill, and skills are equivalent (e.g. `npx @koco-co/skills install --yes`).',
    '',
    'Global options:',
    '  -h, --help      Show help (works per command, e.g. `sk install --help`)',
    '  -v, --version   Show version',
    '  --no-color      Disable ANSI colors (also honors NO_COLOR)',
    '',
    'Agents:',
    '  universal, codex, cursor, gemini, opencode, claude',
    '  Compatible agents (codex/cursor/gemini/opencode) write only .agents/skills; claude writes .agents/skills and .claude/skills.',
    '',
    'Write options:',
    '  -g, --global    Use global directories (default root is cwd; does not walk up to git root)',
    '  --group <name>  Select skills by group, repeatable (unions with --skill)',
    '  --skill <name>  Select skills by name, repeatable (non-interactive uninstall requires --skill or --group)',
    '  --force         Overwrite differing targets; invalid targets (symlink/non-dir/bad SKILL.md) are never overwritten',
    '  --yes           Run non-interactively with defaults',
    '  --dry-run       Print plan without creating directories or writing files',
    '  --json          Print a single JSON object to stdout; write commands require --yes or --dry-run',
    '',
    'Exit codes:',
    '  0 ok / no-op    1 failure (incl. partial)    2 usage error',
    '  3 unresolved conflict    130 interrupted',
    '',
    'Run `sk help <command>` for details, or `sk` in a TTY to open the TUI.',
  ].join('\n');
}

const INSTALL_HELP = `sk install — Install skills

Usage:
  sk install [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]

Description:
  Install skills from the built-in snapshot into the current project (default) or global (-g).
  With --yes and no agent specified, writes only to universal (.agents/skills).
  Selecting claude writes both .agents/skills and .claude/skills. Compatible agents
  (codex/cursor/gemini/opencode) read .agents/skills and only write there.

Options:
  -g, --global        Install to global directories under $HOME
  --group <name>      Install skills in the given group, repeatable (unions with --skill)
  --skill <name>      Install the named skill, repeatable
  --force             Overwrite differing targets; invalid targets are still rejected
  --yes               Skip prompts and run non-interactively
  --dry-run           Preview plan and prechecks without writing to disk
  --json              Output a single JSON object to stdout; requires --yes or --dry-run
  --no-color          Disable colors

Target states:
  missing   install
  same      skip automatically (idempotent, exit 0)
  differs   conflict in non-interactive mode (exit 3) unless --force
  invalid   symlink, regular file, or unparseable SKILL.md; never overwritten

Examples:
  sk install                                # interactive install (project)
  sk install claude --yes                   # write .agents and .claude
  sk install -g codex --yes                 # global install to ~/.agents/skills
  sk install --group develop --yes
  sk install --skill git-dev-workflow --yes
  sk install --dry-run --json
  npx @koco-co/skills install --yes`;

const UNINSTALL_HELP = `sk uninstall — Uninstall skills

Usage:
  sk uninstall [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]

Description:
  Removes only directories whose name and SKILL.md frontmatter name match the built-in snapshot.
  Never follows symlinks and never deletes the parent skills/ directory.
  Omitting agents cleans every installed location in the scope; specifying claude removes only
  .claude/skills; specifying codex removes only .agents/skills; specifying cursor/gemini/opencode
  removes .agents/skills and also cleans their legacy directories (.cursor/skills, .gemini/skills,
  .opencode/skills), which may affect other compatible agents.
  Non-interactive uninstall requires --skill or --group.

Options:
  -g, --global        Operate on global directories
  --group <name>      Uninstall skills in the given group, repeatable (unions with --skill)
  --skill <name>      Uninstall the named skill, repeatable (at least one of --skill/--group required)
  --force             Allow removing differing directories (may contain local edits or third-party skills)
  --yes               Skip prompts and run non-interactively
  --dry-run           Preview plan and prechecks without deleting files
  --json              Output a single JSON object to stdout; requires --yes or --dry-run
  --no-color          Disable colors

Behavior:
  Differing targets require an extra confirmation interactively, or --force non-interactively (exit 3 otherwise).
  Invalid targets (symlink/non-dir/bad SKILL.md) are never removed (exit 3).

Examples:
  sk uninstall --skill git-dev-workflow --yes
  sk uninstall --group plan --yes
  sk uninstall claude --skill git-dev-workflow --dry-run --json
  sk uninstall -g --skill git-dev-workflow --force --yes`;

const UPDATE_HELP = `sk update — Update installed skills or the CLI itself

Usage:
  sk update [agent...] [-g] [--group <name>...] [--skill <name>...] [--force] [--yes] [--dry-run] [--json]
  sk update --self [--yes] [--dry-run] [--json]

Description:
  Refresh installed skills from the built-in snapshot (offline). Only differing copies are updated;
  local modifications will be overwritten after confirmation or --yes. Skills removed from the snapshot
  are not deleted automatically, and invalid/foreign directories are never touched.

  --self upgrades the CLI package according to how it was installed (npm/pnpm/yarn/bun global or local).
  When run via npx or when the install method cannot be determined, only prints the upgrade command.
  --self cannot be combined with agents, --skill, --group, or -g.

Options:
  -g, --global        Update global directories
  --group <name>      Update skills in the given group, repeatable (unions with --skill)
  --skill <name>      Update the named skill, repeatable
  --force             Accepted for parity with install/uninstall (update always overwrites differing targets once confirmed)
  --yes               Skip prompts and run non-interactively
  --dry-run           Preview plan or upgrade command without writing or upgrading
  --json              Output a single JSON object to stdout; requires --yes or --dry-run
  --self              Upgrade the CLI itself
  --no-color          Disable colors

Examples:
  sk update                                 # interactively select differing skills
  sk update claude --skill git-dev-workflow --yes
  sk update -g --yes
  sk update --self --dry-run
  sk update --self --yes`;

const LIST_HELP = `sk list — List built-in and installed skills

Usage:
  sk list [-g] [--group <name>...] [--installed] [--json]

Description:
  Displays built-in skills grouped by group with their current status at each location.
  Defaults to project scope; pass -g for global scope.

Options:
  -g, --global      Inspect global locations
  --group <name>    Show only the specified group, repeatable
  --installed       Show only installed skills
  --json            Output a single JSON object to stdout

Examples:
  sk list
  sk list --group develop
  sk list --installed
  sk list -g --json`;

const HELP_HELP = `sk help — Show help

Usage:
  sk help [command]

Commands:
  install, uninstall, update, list, help, version

Examples:
  sk help install
  sk install --help`;

const VERSION_HELP = `sk version — Show version info

Usage:
  sk version

Prints CLI version, snapshot commit and timestamp, skill count, and Node version.`;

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
