import { parseArgs } from './args.js';
import { AppError, EXIT } from './errors.js';
import { HELP_TOPICS, isHelpTopic } from './help.js';
import { createRuntime, type Runtime } from './runtime.js';
import { configureColor } from './style.js';
import type { Scope } from './types.js';
import { runList } from './commands/list.js';
import {
  emitHelp,
  emitVersion,
  formatVersionText,
  helpPayload,
  loadSnapshotSafe,
  versionPayload,
  versionText,
  type HelpPayload,
  type SnapshotLookup,
} from './commands/meta.js';
import { reportFailure, type FailureContext } from './commands/shared.js';
import { runWriteCommand } from './commands/write.js';

export {
  formatVersionText,
  loadSnapshotSafe,
  versionPayload,
  versionText,
};
export type { HelpPayload, SnapshotLookup };

/** Run one CLI invocation and return the process exit code. */
export async function runCli(
  argv: readonly string[],
  runtime: Runtime = createRuntime(),
): Promise<number> {
  const { options, error } = parseArgs(argv);
  configureColor({ noColor: options.noColor, env: runtime.env, stream: runtime.stdout });

  // `help` and `version` are informational and never have a write scope or dry-run mode.
  const informationalCommand = options.command === 'help' || options.command === 'version';
  const scope: Scope = !informationalCommand && options.global ? 'global' : 'project';
  const baseContext: FailureContext = {
    command: options.command,
    json: options.json,
    dryRun: informationalCommand ? false : options.dryRun,
    scope,
  };

  if (error) {
    return reportFailure(runtime, error, baseContext);
  }

  // -h / --help and -v / --version take precedence over the command.
  if (options.help) {
    const topic =
      options.command === null || options.command === 'help' ? null : options.command;
    return emitHelp(runtime, helpPayload(topic), options.json);
  }
  if (options.version) {
    return emitVersion(runtime, versionPayload(runtime), options.json);
  }

  switch (options.command) {
    case null: {
      const hasOtherOptions =
        options.yes ||
        options.dryRun ||
        options.force ||
        options.self ||
        options.global ||
        options.installed ||
        options.skillNames.length > 0 ||
        options.groups.length > 0 ||
        options.positionals.length > 0;
      if (hasOtherOptions) {
        return reportFailure(
          runtime,
          new AppError('E_USAGE', 'This option requires a subcommand', {
            exitCode: EXIT.USAGE,
            hint: 'Run `sk help` for available commands',
          }),
          baseContext,
        );
      }
      if (options.json) {
        return reportFailure(
          runtime,
          new AppError('E_USAGE', 'Missing command', {
            exitCode: EXIT.USAGE,
            hint: 'Commands: install, uninstall, update, list, help, version',
          }),
          baseContext,
        );
      }
      if (!runtime.isTTY) {
        // Non-interactive without a command: print help and exit with usage code (requirement 6.7).
        emitHelp(runtime, helpPayload(null), false);
        runtime.stderr.write('No command specified in non-interactive mode (non-TTY). Run e.g. `sk install --yes` or `sk help`.\n');
        return EXIT.USAGE;
      }
      // Interactive terminal: always enter the TUI; narrow widths are handled by the renderer.
      const { runTui } = await import('./tui/app.js');
      return runTui(runtime);
    }
    case 'help': {
      const topic = options.positionals[0];
      if (topic === undefined) return emitHelp(runtime, helpPayload(null), options.json);
      if (!isHelpTopic(topic)) {
        return reportFailure(
          runtime,
          new AppError('E_USAGE', `Unknown help topic: ${topic}`, {
            exitCode: EXIT.USAGE,
            hint: `Available topics: ${HELP_TOPICS.join(', ')}`,
          }),
          baseContext,
        );
      }
      return emitHelp(runtime, helpPayload(topic), options.json);
    }
    case 'version':
      return emitVersion(runtime, versionPayload(runtime), options.json);
    case 'list':
      return runList(options, runtime);
    case 'install':
    case 'uninstall':
    case 'update':
      return runWriteCommand(options, runtime);
  }
}


/** Entry-point helper used by cli.ts. */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  return runCli(argv, createRuntime());
}
