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
            recordError(usageError('--skill requires a skill name', 'Example: sk install --skill git-dev-workflow --yes'));
          } else {
            value = next;
            i += 1;
          }
        } else {
          value = token.slice('--skill='.length);
          if (value === '') {
            recordError(usageError('--skill requires a skill name', 'Example: sk install --skill git-dev-workflow --yes'));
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
            recordError(usageError('--group requires a group name', 'Example: sk install --group develop --yes'));
          } else {
            value = next;
            i += 1;
          }
        } else {
          value = token.slice('--group='.length);
          if (value === '') {
            recordError(usageError('--group requires a group name', 'Example: sk install --group develop --yes'));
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
      recordError(usageError(`Unknown option: ${token}`, 'Run `sk help` for available options'));
      continue;
    }

    if (!endOfOptions && token.startsWith('-') && token.length > 1) {
      const flag = SHORT_FLAGS[token];
      if (flag) {
        (options[flag] as boolean) = true;
        continue;
      }
      recordError(usageError(`Unknown option: ${token}`, 'Run `sk help` for available options'));
      continue;
    }

    // Positional argument.
    if (options.command === null) {
      if (isCommandName(token)) {
        options.command = token;
      } else {
        recordError(
          new AppError('E_UNKNOWN_COMMAND', `Unknown command: ${token}`, {
            exitCode: EXIT.USAGE,
            hint: 'Run `sk help` for available commands',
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

  // Help/version flags short-circuit command-specific validation, except for the explicit
  // help/version commands, which still validate their own applicability rules below.
  if ((options.help || options.version) && options.command !== 'help' && options.command !== 'version') {
    return { options };
  }

  const command = options.command;

  if (command === 'install' || command === 'uninstall' || command === 'update') {
    options.agents = [...options.positionals];

    if (options.installed) {
      return {
        options,
        error: usageError('--installed is only valid with the list command'),
      };
    }
    if (options.self) {
      if (command !== 'update') {
        return {
          options,
          error: conflictError('E_OPTION_CONFLICT', '--self is only valid with the update command', 'Example: sk update --self'),
        };
      }
      if (options.global || options.skillNames.length > 0 || options.groups.length > 0 || options.agents.length > 0) {
        return {
          options,
          error: conflictError(
            'E_OPTION_CONFLICT',
            '--self cannot be combined with agents, --skill, --group, or -g',
            'Example: sk update --self',
          ),
        };
      }
    }
    return { options };
  }

  if (command === 'list') {
    const bad: string[] = [];
    if (options.positionals.length > 0) bad.push('positional arguments');
    if (options.force) bad.push('--force');
    if (options.yes) bad.push('--yes');
    if (options.dryRun) bad.push('--dry-run');
    if (options.self) bad.push('--self');
    if (options.skillNames.length > 0) bad.push('--skill');
    if (bad.length > 0) {
      return {
        options,
        error: usageError(`list does not support: ${bad.join(', ')}`, 'Example: sk list [-g] [--group <name>...] [--installed] [--json]'),
      };
    }
    return { options };
  }

  if (command === 'help') {
    options.agents = [];
    if (options.positionals.length > 1) {
      return { options, error: usageError('help accepts at most one command name', 'Example: sk help install') };
    }
    const bad = unsupportedReadOnlyOptions(options);
    if (bad.length > 0) {
      return {
        options,
        error: usageError(`help does not support: ${bad.join(', ')}`, 'Example: sk help [command] [--json]'),
      };
    }
    return { options };
  }

  if (command === 'version') {
    if (options.positionals.length > 0) {
      return { options, error: usageError('version does not accept positional arguments', 'Example: sk version') };
    }
    const bad = unsupportedReadOnlyOptions(options);
    if (bad.length > 0) {
      return {
        options,
        error: usageError(`version does not support: ${bad.join(', ')}`, 'Example: sk version [--json]'),
      };
    }
    return { options };
  }

  return { options };
}

/** Options that only make sense for commands that read or mutate skill installations. */
function unsupportedReadOnlyOptions(options: ParsedOptions): string[] {
  const bad: string[] = [];
  if (options.global) bad.push('--global');
  if (options.installed) bad.push('--installed');
  if (options.force) bad.push('--force');
  if (options.yes) bad.push('--yes');
  if (options.dryRun) bad.push('--dry-run');
  if (options.self) bad.push('--self');
  if (options.skillNames.length > 0) bad.push('--skill');
  if (options.groups.length > 0) bad.push('--group');
  return bad;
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
      throw new AppError('E_UNKNOWN_AGENT', `Unknown agent: ${agent}`, {
        exitCode: EXIT.USAGE,
        hint: `Valid agents: ${validIds.join(', ')}; Example: ${equivalentCommand(examples.command, examples.fallbackAgents, { yes: true })}`,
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
