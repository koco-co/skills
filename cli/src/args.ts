import { AppError, EXIT } from './errors.js';

export type CommandName = 'install' | 'uninstall' | 'update' | 'list' | 'help' | 'version';

export const COMMAND_NAMES: readonly CommandName[] = [
  'install',
  'uninstall',
  'update',
  'list',
  'help',
  'version',
];

export interface ParsedOptions {
  global: boolean;
  installed: boolean;
  json: boolean;
  skillNames: string[];
  groups: string[];
  force: boolean;
  yes: boolean;
  dryRun: boolean;
  self: boolean;
  help: boolean;
  version: boolean;
  noColor: boolean;
  command: CommandName | null;
  /** Agent ids (positional arguments of install/uninstall/update). */
  agents: string[];
  /** Raw positional arguments (help target, or agents). */
  positionals: string[];
}

export interface ParseResult {
  options: ParsedOptions;
  error?: AppError;
}

export function isCommandName(value: string): value is CommandName {
  return (COMMAND_NAMES as readonly string[]).includes(value);
}

export function createDefaultOptions(): ParsedOptions {
  return {
    global: false,
    installed: false,
    json: false,
    skillNames: [],
    groups: [],
    force: false,
    yes: false,
    dryRun: false,
    self: false,
    help: false,
    version: false,
    noColor: false,
    command: null,
    agents: [],
    positionals: [],
  };
}

function usageError(message: string, hint?: string): AppError {
  return new AppError('E_USAGE', message, { exitCode: EXIT.USAGE, hint });
}

function conflictError(code: string, message: string, hint?: string): AppError {
  return new AppError(code, message, { exitCode: EXIT.USAGE, hint });
}

const LONG_FLAGS: Record<string, keyof ParsedOptions> = {
  '--global': 'global',
  '--installed': 'installed',
  '--json': 'json',
  '--force': 'force',
  '--yes': 'yes',
  '--dry-run': 'dryRun',
  '--self': 'self',
  '--help': 'help',
  '--version': 'version',
  '--no-color': 'noColor',
};

const SHORT_FLAGS: Record<string, keyof ParsedOptions> = {
  '-g': 'global',
  '-y': 'yes',
  '-h': 'help',
  '-v': 'version',
};

/** Parse raw argv (without node/script) into options; never throws. */
export function parseArgs(argv: readonly string[]): ParseResult {
  const options = createDefaultOptions();
  let scanError: AppError | undefined;
  let endOfOptions = false;

  const recordError = (error: AppError): void => {
    if (!scanError) scanError = error;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;

    if (!endOfOptions && token === '--') {
      endOfOptions = true;
      continue;
    }

    if (!endOfOptions && token.startsWith('--')) {
      if (token === '--skill' || token.startsWith('--skill=')) {
        let value: string | undefined;
        if (token === '--skill') {
          const next = argv[i + 1];
          if (next === undefined || next === '' || next.startsWith('-')) {
            recordError(usageError('--skill 需要一个 Skill 名称', '示例: sk install --skill git-dev-workflow --yes'));
          } else {
            value = next;
            i += 1;
          }
        } else {
          value = token.slice('--skill='.length);
          if (value === '') {
            recordError(usageError('--skill 需要一个 Skill 名称', '示例: sk install --skill git-dev-workflow --yes'));
            value = undefined;
          }
        }
        if (value !== undefined) options.skillNames.push(value);
        continue;
      }
      if (token === '--group' || token.startsWith('--group=')) {
        let value: string | undefined;
        if (token === '--group') {
          const next = argv[i + 1];
          if (next === undefined || next === '' || next.startsWith('-')) {
            recordError(usageError('--group 需要一个分组名称', '示例: sk install --group develop --yes'));
          } else {
            value = next;
            i += 1;
          }
        } else {
          value = token.slice('--group='.length);
          if (value === '') {
            recordError(usageError('--group 需要一个分组名称', '示例: sk install --group develop --yes'));
            value = undefined;
          }
        }
        if (value !== undefined) options.groups.push(value);
        continue;
      }
      const flag = LONG_FLAGS[token];
      if (flag) {
        (options[flag] as boolean) = true;
        continue;
      }
      recordError(usageError(`未知选项: ${token}`, '运行 `sk help` 查看可用选项'));
      continue;
    }

    if (!endOfOptions && token.startsWith('-') && token.length > 1) {
      const flag = SHORT_FLAGS[token];
      if (flag) {
        (options[flag] as boolean) = true;
        continue;
      }
      recordError(usageError(`未知选项: ${token}`, '运行 `sk help` 查看可用选项'));
      continue;
    }

    // Positional argument.
    if (options.command === null) {
      if (isCommandName(token)) {
        options.command = token;
      } else {
        recordError(
          new AppError('E_UNKNOWN_COMMAND', `未知命令: ${token}`, {
            exitCode: EXIT.USAGE,
            hint: '运行 `sk help` 查看可用命令',
          }),
        );
      }
    } else {
      options.positionals.push(token);
    }
  }

  if (scanError) {
    return { options, error: scanError };
  }

  // Help/version flags short-circuit command-specific validation.
  if (options.help || options.version) {
    if (options.command === 'help' || options.command === 'version') {
      // `sk help --help` / `sk version --help` are still help/version requests.
    }
    return { options };
  }

  const command = options.command;

  if (command === 'install' || command === 'uninstall' || command === 'update') {
    options.agents = [...options.positionals];

    if (options.installed) {
      return {
        options,
        error: usageError('--installed 仅适用于 list 命令'),
      };
    }
    if (options.self) {
      if (command !== 'update') {
        return {
          options,
          error: conflictError('E_OPTION_CONFLICT', '--self 仅适用于 update 命令', '示例: sk update --self'),
        };
      }
      if (options.global || options.skillNames.length > 0 || options.groups.length > 0 || options.agents.length > 0) {
        return {
          options,
          error: conflictError(
            'E_OPTION_CONFLICT',
            '--self 不能与 agent、--skill、--group、-g 同时使用',
            '示例: sk update --self',
          ),
        };
      }
    }
    return { options };
  }

  if (command === 'list') {
    const bad: string[] = [];
    if (options.positionals.length > 0) bad.push('位置参数');
    if (options.force) bad.push('--force');
    if (options.yes) bad.push('--yes');
    if (options.dryRun) bad.push('--dry-run');
    if (options.self) bad.push('--self');
    if (options.skillNames.length > 0) bad.push('--skill');
    if (bad.length > 0) {
      return {
        options,
        error: usageError(`list 命令不支持: ${bad.join('、')}`, '示例: sk list [-g] [--installed] [--json]'),
      };
    }
    return { options };
  }

  if (command === 'help') {
    options.agents = [];
    if (options.positionals.length > 1) {
      return { options, error: usageError('help 命令最多接受一个命令名', '示例: sk help install') };
    }
    return { options };
  }

  if (command === 'version') {
    if (options.positionals.length > 0) {
      return { options, error: usageError('version 命令不接受位置参数', '示例: sk version') };
    }
    return { options };
  }

  return { options };
}

/** Build the equivalent non-interactive command for the given write action. */
export function equivalentCommand(
  command: 'install' | 'uninstall' | 'update',
  agents: readonly string[],
  options: {
    global?: boolean;
    skillNames?: readonly string[];
    groups?: readonly string[];
    force?: boolean;
    yes?: boolean;
  },
): string {
  const parts: string[] = ['sk', command, ...agents];
  if (options.global) parts.push('-g');
  for (const group of options.groups ?? []) {
    parts.push('--group', group);
  }
  for (const name of options.skillNames ?? []) {
    parts.push('--skill', name);
  }
  if (options.force) parts.push('--force');
  if (options.yes !== false) parts.push('--yes');
  return parts.join(' ');
}

/** Build an equivalent command for a single skill. */
export function equivalentSkillCommand(
  command: 'install' | 'uninstall' | 'update',
  agents: readonly string[],
  options: { global?: boolean; skillName: string; force?: boolean; yes?: boolean },
): string {
  return equivalentCommand(command, agents, {
    global: options.global,
    skillNames: [options.skillName],
    force: options.force,
    yes: options.yes,
  });
}

/** Validate agent ids; throws E_UNKNOWN_AGENT (exit 2) listing valid ids. */
export function validateAgentIds(
  agents: readonly string[],
  validIds: readonly string[],
  examples: { command: 'install' | 'uninstall' | 'update'; fallbackAgents: readonly string[] },
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const agent of agents) {
    if (!validIds.includes(agent)) {
      throw new AppError('E_UNKNOWN_AGENT', `未知的 agent: ${agent}`, {
        exitCode: EXIT.USAGE,
        hint: `可用 agent: ${validIds.join('、')}；示例: ${equivalentCommand(examples.command, examples.fallbackAgents, { yes: true })}`,
      });
    }
    if (!seen.has(agent)) {
      seen.add(agent);
      result.push(agent);
    }
  }
  return result;
}

/** Deduplicate skill names preserving order. */
export function dedupe(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}
