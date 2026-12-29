import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  AGENTS,
  ALL_LOCATION_KINDS,
  agentScopedLocationKinds,
  isAgentDetected,
  type ScopeEnv,
} from './agents.js';
import {
  equivalentCommand,
  parseArgs,
  validateAgentIds,
  type CommandName,
  type ParsedOptions,
} from './args.js';
import { AppError, EXIT, type AppErrorCode } from './errors.js';
import { executePlan, type ExecutionReport } from './executor.js';
import { HELP_TOPICS, helpFor, isHelpTopic, rootHelp } from './help.js';
import { promptConfirm, promptHomeConfirm } from './confirm.js';
import {
  InterruptedError,
  isInterrupted,
  runTerminalRestore,
} from './interrupt.js';
import {
  buildErrorJson,
  buildListJson,
  buildReportJson,
  buildSelfJson,
  errorKind,
  formatErrorLine,
  formatListText,
  formatReportText,
  formatSelfText,
  installedRows,
  isConflictError,
} from './output.js';
import {
  buildInstallPlan,
  buildUninstallPlan,
  buildUpdatePlan,
  resolveSkillSelection,
} from './plan.js';
import { createRuntime, type Runtime } from './runtime.js';
import { buildSelfReport, detectSelfUpdate, type SelfUpdatePlan } from './self-update.js';
import { loadSnapshot } from './snapshot.js';
import { buildListRows } from './status.js';
import { configureColor } from './style.js';
import type { TuiContext, TuiState } from './tui/state.js';
import type {
  AgentId,
  JsonOutput,
  Plan,
  Scope,
  Snapshot,
  WriteCommand,
} from './types.js';
import { CLI_NAME, CLI_VERSION } from './version.js';

export function scopeEnvFor(runtime: Runtime, scope: Scope): ScopeEnv {
  return {
    scope,
    cwd: runtime.cwd,
    home: runtime.home,
    xdgConfigHome: runtime.env.XDG_CONFIG_HOME,
    env: runtime.env,
  };
}

function toAppError(err: unknown, fallbackCode: AppErrorCode | string = 'E_INTERNAL'): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(fallbackCode, message, {
    exitCode: EXIT.RUNTIME,
    details: err instanceof Error ? err.stack : undefined,
    cause: err,
  });
}

function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const normalize = (value: string): string => {
    let resolved = path.resolve(value);
    try {
      resolved = realpathSync(resolved);
    } catch {
      // Path does not exist yet: compare the resolved form.
    }
    return platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(a) === normalize(b);
}

interface FailureContext {
  command: CommandName | null;
  json: boolean;
  dryRun: boolean;
  scope: Scope;
}

function reportFailure(runtime: Runtime, error: AppError, context: FailureContext): number {
  const command = context.command;
  if (context.json) {
    const payload = buildErrorJson({
      command: command ?? 'unknown',
      dryRun: context.dryRun,
      scope: context.scope,
      errors: [error.toInfo()],
    });
    runtime.stdout.write(`${JSON.stringify(payload)}\n`);
    return error.exitCode;
  }
  let text = `Error: ${error.message}\n`;
  if (error.hint) text += `Hint: ${error.hint}\n`;
  runtime.stderr.write(text);
  if (runtime.debug) {
    if (error.details) runtime.stderr.write(`Debug: ${error.details}\n`);
    if (error.stack) runtime.stderr.write(`${error.stack}\n`);
  }
  return error.exitCode;
}

export interface SnapshotLookup {
  snapshot?: Snapshot;
  error?: string;
}

export function loadSnapshotSafe(runtime: Runtime): SnapshotLookup {
  try {
    return { snapshot: loadSnapshot(runtime.assetsDir) };
  } catch (err) {
    return { error: toAppError(err, 'E_SNAPSHOT').message };
  }
}

interface VersionPayload {
  name: string;
  version: string;
  node: string;
  snapshot: { commit: string; generatedAt: string; skillCount: number } | null;
  snapshotError?: string;
}

export function versionPayload(runtime: Runtime, lookup?: SnapshotLookup): VersionPayload {
  const found = lookup ?? loadSnapshotSafe(runtime);
  const payload: VersionPayload = {
    name: CLI_NAME,
    version: CLI_VERSION,
    node: process.version,
    snapshot: found.snapshot
      ? {
          commit: found.snapshot.commit,
          generatedAt: found.snapshot.generatedAt,
          skillCount: found.snapshot.skills.length,
        }
      : null,
  };
  if (found.error !== undefined) payload.snapshotError = found.error;
  return payload;
}

export function formatVersionText(payload: VersionPayload): string {
  const lines: string[] = [`${payload.name} ${payload.version}`];
  if (payload.snapshot) {
    lines.push(`Snapshot: ${payload.snapshot.commit} (${payload.snapshot.generatedAt})`);
    lines.push(`Skills: ${payload.snapshot.skillCount}`);
  } else {
    lines.push(`Snapshot: unavailable (${payload.snapshotError ?? 'unknown error'})`);
  }
  lines.push(`Node: ${payload.node}`);
  return lines.join('\n');
}

export function versionText(runtime: Runtime, lookup?: SnapshotLookup): string {
  return formatVersionText(versionPayload(runtime, lookup));
}

export interface HelpPayload {
  topic: string | null;
  text: string;
}

function helpPayload(topic: string | null): HelpPayload {
  return { topic, text: topic === null ? rootHelp() : helpFor(topic as CommandName) };
}

function helpJson(payload: HelpPayload): JsonOutput {
  return {
    schemaVersion: 1,
    command: 'help',
    ok: true,
    dryRun: false,
    scope: 'project',
    results: [],
    errors: [],
    help: payload,
  };
}

function versionJson(payload: VersionPayload): JsonOutput {
  return {
    schemaVersion: 1,
    command: 'version',
    ok: true,
    dryRun: false,
    scope: 'project',
    results: [],
    errors: [],
    version: payload,
  };
}

function emitHelp(runtime: Runtime, payload: HelpPayload, json: boolean): number {
  if (json) runtime.stdout.write(`${JSON.stringify(helpJson(payload))}\n`);
  else runtime.stdout.write(`${payload.text}\n`);
  return EXIT.OK;
}

function emitVersion(runtime: Runtime, payload: VersionPayload, json: boolean): number {
  if (json) runtime.stdout.write(`${JSON.stringify(versionJson(payload))}\n`);
  else runtime.stdout.write(`${formatVersionText(payload)}\n`);
  return EXIT.OK;
}

function cancelled(runtime: Runtime): number {
  runtime.stderr.write('Cancelled; no files were written.\n');
  return EXIT.INTERRUPTED;
}

function handlePromptError(runtime: Runtime, err: unknown, context: FailureContext): number {
  try {
    runTerminalRestore();
  } catch {
    // Terminal restore is best effort.
  }
  if (err instanceof AppError && err.code === 'E_CANCELLED') {
    runtime.stderr.write('Cancelled; no files were written.\n');
    return EXIT.INTERRUPTED;
  }
  return reportFailure(runtime, toAppError(err), context);
}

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

async function runList(options: ParsedOptions, runtime: Runtime): Promise<number> {
  const scope: Scope = options.global ? 'global' : 'project';
  const context: FailureContext = {
    command: 'list',
    json: options.json,
    dryRun: false,
    scope,
  };
  let snapshot: Snapshot;
  try {
    snapshot = loadSnapshot(runtime.assetsDir);
  } catch (err) {
    return reportFailure(runtime, toAppError(err, 'E_SNAPSHOT'), context);
  }
  const env = scopeEnvFor(runtime, scope);
  let filteredSnapshot = snapshot;
  if (options.groups.length > 0) {
    try {
      const selected = resolveSkillSelection(snapshot, null, options.groups, 'list');
      const names = new Set(selected.map((skill) => skill.name));
      filteredSnapshot = {
        ...snapshot,
        skills: selected,
        getSkill: (name: string) => (names.has(name) ? snapshot.getSkill(name) : undefined),
      };
    } catch (err) {
      return reportFailure(runtime, toAppError(err), context);
    }
  }
  const rows = buildListRows(filteredSnapshot, env, ALL_LOCATION_KINDS);
  if (options.json) {
    const visible = options.installed ? installedRows(rows) : rows;
    runtime.stdout.write(`${JSON.stringify(buildListJson(visible, scope))}\n`);
    return EXIT.OK;
  }
  runtime.stdout.write(`${formatListText(filteredSnapshot, env, rows, options.installed)}\n`);
  return EXIT.OK;
}

async function runWriteCommand(options: ParsedOptions, runtime: Runtime): Promise<number> {
  const command = options.command as WriteCommand;
  const scope: Scope = options.global ? 'global' : 'project';
  const context: FailureContext = {
    command,
    json: options.json,
    dryRun: options.dryRun,
    scope,
  };
  const fail = (err: AppError): number => reportFailure(runtime, err, context);

  if (command === 'update' && options.self) {
    return runSelfUpdate(options, runtime);
  }

  const json = options.json;
  const dryRun = options.dryRun;
  const interactive = runtime.isTTY && !json && !options.yes && !dryRun;

  try {
    validateAgentIds(options.agents, AGENTS.map((agent) => agent.id), {
      command,
      fallbackAgents: ['universal'],
    });
  } catch (err) {
    return fail(toAppError(err));
  }

  const equivalentOptions = {
    global: options.global,
    skillNames: options.skillNames,
    groups: options.groups,
    force: options.force,
    yes: true,
  };

  // --json write commands are non-interactive and must opt in explicitly.
  if (json && !options.yes && !dryRun) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', '--json with write commands requires --yes or --dry-run', {
        exitCode: EXIT.USAGE,
        hint: `Example: ${equivalentCommand(command, options.agents, equivalentOptions)} --json`,
      }),
    );
  }

  if (!options.yes && !dryRun && !interactive) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', `Non-interactive ${command} requires --yes or --dry-run`, {
        exitCode: EXIT.USAGE,
        hint: `Equivalent: ${equivalentCommand(command, options.agents, equivalentOptions)}`,
      }),
    );
  }

  if (command === 'uninstall' && !interactive && options.skillNames.length === 0 && options.groups.length === 0) {
    return fail(
      new AppError('E_USAGE', 'Non-interactive uninstall requires --skill or --group', {
        exitCode: EXIT.USAGE,
        hint: `Example: ${equivalentCommand('uninstall', options.agents, equivalentOptions)}`,
      }),
    );
  }

  // cwd == HOME: project scope collides with the global directories.
  if (scope === 'project' && samePath(runtime.cwd, runtime.home, runtime.platform)) {
    if (dryRun) {
      runtime.stderr.write(
        'Warning: current directory is $HOME; project and global paths are identical. Consider passing -g.\n',
      );
    } else if (interactive) {
      try {
        const accepted = await promptHomeConfirm(runtime);
        if (!accepted) return cancelled(runtime);
      } catch (err) {
        return handlePromptError(runtime, err, context);
      }
    } else {
      return fail(
        new AppError('E_CONFIRM_REQUIRED', 'Current directory is $HOME; project and global paths are identical', {
          exitCode: EXIT.USAGE,
          hint: `Pass -g to target global scope explicitly, or confirm interactively. Example: ${equivalentCommand(command, options.agents, { ...equivalentOptions, global: true })}`,
        }),
      );
    }
  }

  let snapshot: Snapshot;
  try {
    snapshot = loadSnapshot(runtime.assetsDir);
  } catch (err) {
    return fail(toAppError(err, 'E_SNAPSHOT'));
  }

  const env = scopeEnvFor(runtime, scope);
  const agentIds: AgentId[] | null =
    options.agents.length > 0 ? (options.agents as AgentId[]) : null;

  if (interactive) {
    return runInteractiveWriteCommand(command, options, snapshot, env, agentIds, runtime, fail);
  }

  let plan: Plan;
  try {
    if (command === 'install') {
      plan = buildInstallPlan({
        snapshot,
        env,
        force: options.force,
        interactive: false,
        agentIds,
        skillNames: options.skillNames.length > 0 ? options.skillNames : null,
        groups: options.groups.length > 0 ? options.groups : null,
      });
    } else if (command === 'uninstall') {
      plan = buildUninstallPlan({
        snapshot,
        env,
        force: options.force,
        interactive: false,
        agentIds,
        skillNames: options.skillNames.length > 0 ? options.skillNames : null,
        groups: options.groups.length > 0 ? options.groups : null,
      });
    } else {
      plan = buildUpdatePlan({
        snapshot,
        env,
        force: options.force,
        interactive: false,
        agentIds,
        skillNames: options.skillNames.length > 0 ? options.skillNames : null,
        groups: options.groups.length > 0 ? options.groups : null,
      });
    }
  } catch (err) {
    return fail(toAppError(err));
  }

  for (const warning of plan.warnings) runtime.stderr.write(`Warning: ${warning}\n`);

  let report: ExecutionReport;
  try {
    report = await executePlan(plan, { snapshot, env, dryRun });
  } catch (err) {
    if (err instanceof InterruptedError || isInterrupted()) {
      runtime.stderr.write('Interrupted; cleaned up temporary files and restored state.\n');
      return EXIT.INTERRUPTED;
    }
    return fail(toAppError(err, 'E_IO'));
  }

  if (json) {
    runtime.stdout.write(`${JSON.stringify(buildReportJson(report))}\n`);
    return report.exitCode;
  }

  runtime.stdout.write(`${formatReportText(report)}\n`);
  for (const item of report.errors) {
    runtime.stderr.write(`${formatErrorLine(item, errorKind(item))}\n`);
  }
  if (!report.dryRun && report.errors.some((item) => isConflictError(item))) {
    runtime.stderr.write(
      'Hint: use --force to overwrite differing targets (invalid targets are never overwritten), or preview with --dry-run.\n',
    );
  }
  return report.exitCode;
}

async function runInteractiveWriteCommand(
  command: WriteCommand,
  options: ParsedOptions,
  snapshot: Snapshot,
  env: ScopeEnv,
  agentIds: AgentId[] | null,
  runtime: Runtime,
  fail: (err: AppError) => number,
): Promise<number> {
  const { runTui } = await import('./tui/app.js');
  const {
    defaultInstallSelection,
    uninstallChoices,
    uninstallLocationKinds,
    updateChoices,
  } = await import('./tui/state.js');

  const scope = env.scope;
  const ctx: TuiContext = {
    snapshot,
    envProject: scopeEnvFor(runtime, 'project'),
    envGlobal: scopeEnvFor(runtime, 'global'),
    version: CLI_VERSION,
    cliName: 'sk',
    nodeVersion: process.versions.node,
    platform: runtime.platform,
    columns: runtime.stdout.columns ?? 80,
    rows: runtime.stdout.rows ?? 24,
  };

  let requestedSkills: string[] | null = null;
  if (options.skillNames.length > 0 || options.groups.length > 0) {
    try {
      requestedSkills = resolveSkillSelection(
        snapshot,
        options.skillNames.length > 0 ? options.skillNames : null,
        options.groups.length > 0 ? options.groups : null,
        command,
      ).map((s) => s.name);
    } catch (err) {
      return fail(toAppError(err));
    }
  }

  let initialState: TuiState;
  let warnings: string[] = [];

  if (command === 'install') {
    const selectedSkills = requestedSkills ?? defaultInstallSelection(ctx);
    const claudeSelected = agentIds ? agentIds.includes('claude') : isAgentDetected('claude', env);
    if (agentIds !== null) {
      let plan: Plan;
      try {
        plan = buildInstallPlan({
          snapshot,
          env,
          force: options.force,
          interactive: true,
          agentIds,
          skillNames: requestedSkills,
        });
      } catch (err) {
        return fail(toAppError(err));
      }
      warnings = plan.warnings;
      initialState = {
        kind: 'install-preview',
        plan,
        cursor: 0,
        verbose: true,
        skillCursor: 0,
        skillSelected: selectedSkills,
        skillFilterText: '',
        skillFilterActive: false,
        agentCursor: 0,
        claudeSelected,
        agentFilterText: '',
        agentFilterActive: false,
      };
    } else {
      initialState = {
        kind: 'install-agents',
        scope,
        cursor: 0,
        claudeSelected,
        filterText: '',
        filterActive: false,
        selectedSkills,
        skillCursor: 0,
        skillFilterText: '',
        skillFilterActive: false,
      };
    }
  } else if (command === 'uninstall') {
    if (requestedSkills === null) {
      const choices = uninstallChoices(ctx, scope);
      if (choices.length === 0) {
        runtime.stdout.write('No installed skills to uninstall.\n');
        return EXIT.OK;
      }
      initialState = {
        kind: 'uninstall-skills',
        scope,
        cursor: 0,
        selected: [choices[0]!.skill.name],
        filterText: '',
        filterActive: false,
      };
    } else if (agentIds === null) {
      const kinds = uninstallLocationKinds(ctx, scope, requestedSkills);
      if (kinds.length === 0) {
        runtime.stdout.write('No skills to uninstall.\n');
        return EXIT.OK;
      }
      initialState = {
        kind: 'uninstall-locations',
        scope,
        cursor: 0,
        selectedKinds: kinds,
        skillNames: requestedSkills,
        backSkillCursor: 0,
        backSkillFilterText: '',
        backSkillFilterActive: false,
      };
    } else {
      let plan: Plan;
      try {
        plan = buildUninstallPlan({
          snapshot,
          env,
          force: options.force,
          interactive: true,
          agentIds,
          skillNames: requestedSkills,
        });
      } catch (err) {
        return fail(toAppError(err));
      }
      warnings = plan.warnings;
      if (plan.items.length === 0) {
        for (const w of warnings) runtime.stderr.write(`Warning: ${w}\n`);
        runtime.stdout.write('No skills to uninstall.\n');
        return EXIT.OK;
      }
      initialState = {
        kind: 'uninstall-preview',
        plan,
        cursor: 0,
        selectedKinds: agentScopedLocationKinds(agentIds),
        skillNames: requestedSkills,
        backSkillCursor: 0,
        backSkillFilterText: '',
        backSkillFilterActive: false,
      };
    }
  } else {
    if (requestedSkills === null && agentIds === null) {
      const choices = updateChoices(ctx, scope);
      if (choices.length === 0) {
        runtime.stdout.write(
          'All installed skills match the built-in snapshot (or none installed).\nHint: run `sk update --self` to upgrade the CLI.\n',
        );
        return EXIT.OK;
      }
      initialState = {
        kind: 'update-skills',
        scope,
        cursor: 0,
        selected: choices.map((c) => c.skill.name),
        filterText: '',
        filterActive: false,
      };
    } else {
      let plan: Plan;
      try {
        plan = buildUpdatePlan({
          snapshot,
          env,
          force: options.force,
          interactive: true,
          agentIds,
          skillNames: requestedSkills,
        });
      } catch (err) {
        return fail(toAppError(err));
      }
      warnings = plan.warnings;
      if (plan.items.length === 0) {
        for (const w of warnings) runtime.stderr.write(`Warning: ${w}\n`);
        runtime.stdout.write(
          'All installed skills match the built-in snapshot (or none installed).\nHint: run `sk update --self` to upgrade the CLI.\n',
        );
        return EXIT.OK;
      }
      initialState = {
        kind: 'update-preview',
        plan,
        cursor: 0,
        verbose: true,
        skillSelected: requestedSkills ?? [...new Set(plan.items.map((item) => item.skill))],
        skillCursor: 0,
        skillFilterText: '',
        skillFilterActive: false,
      };
    }
  }

  const exitCode = await runTui(runtime, { initialState, singleFlow: true, snapshot });
  for (const w of warnings) runtime.stderr.write(`Warning: ${w}\n`);
  return exitCode;
}

async function runSelfUpdate(options: ParsedOptions, runtime: Runtime): Promise<number> {
  const json = options.json;
  const dryRun = options.dryRun;
  const context: FailureContext = {
    command: 'update',
    json,
    dryRun,
    scope: 'global',
  };
  const fail = (err: AppError): number => reportFailure(runtime, err, context);
  const interactive = runtime.isTTY && !json && !options.yes && !dryRun;

  if (json && !options.yes && !dryRun) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', '--json with write commands requires --yes or --dry-run', {
        exitCode: EXIT.USAGE,
        hint: 'Example: sk update --self --dry-run --json',
      }),
    );
  }
  if (!options.yes && !dryRun && !interactive) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', 'Non-interactive update --self requires --yes or --dry-run', {
        exitCode: EXIT.USAGE,
        hint: 'Equivalent: sk update --self --yes',
      }),
    );
  }

  let selfPlan: SelfUpdatePlan;
  try {
    selfPlan = detectSelfUpdate({
      argv: [process.execPath, ...runtime.argv],
      env: runtime.env,
      platform: runtime.platform,
      cwd: runtime.cwd,
    });
  } catch (err) {
    return fail(toAppError(err, 'E_SELF_UPDATE'));
  }

  if (dryRun || !selfPlan.supported || selfPlan.command === null) {
    const report = buildSelfReport(selfPlan, { dryRun, execute: false, exitCode: null });
    if (json) {
      runtime.stdout.write(`${JSON.stringify(buildSelfJson(report, { dryRun, errors: [] }))}\n`);
    } else {
      runtime.stdout.write(`${formatSelfText(selfPlan, report)}\n`);
    }
    return EXIT.OK;
  }

  if (interactive) {
    try {
      const accepted = await promptConfirm(
        runtime,
        `Run upgrade command to replace the CLI:\n  ${selfPlan.command}\nContinue?`,
        false,
      );
      if (!accepted) {
        runtime.stderr.write('Cancelled; upgrade was not run.\n');
        return EXIT.INTERRUPTED;
      }
    } catch (err) {
      return handlePromptError(runtime, err, context);
    }
  }

  if (!json) runtime.stdout.write(`Running upgrade: ${selfPlan.command}\n`);

  let exitCode = 0;
  let launchError: AppError | null = null;
  try {
    exitCode = await spawnSelfUpdate(selfPlan, runtime, json);
  } catch (err) {
    const appError = toAppError(err, 'E_SELF_UPDATE');
    launchError = appError;
    exitCode = 1;
  }
  const errors = exitCode === 0
    ? []
    : [
        (launchError ??
          new AppError('E_SELF_UPDATE', `Upgrade command failed (exit ${exitCode}): ${selfPlan.command}`, {
            exitCode: EXIT.RUNTIME,
          })).toInfo(),
      ];
  const report = buildSelfReport(selfPlan, { dryRun: false, execute: true, exitCode });
  if (json) {
    runtime.stdout.write(`${JSON.stringify(buildSelfJson(report, { dryRun: false, errors }))}\n`);
  } else {
    runtime.stdout.write(`${formatSelfText(selfPlan, report)}\n`);
    for (const error of errors) runtime.stderr.write(`Error: ${error.message}\n`);
  }
  return exitCode === 0 ? EXIT.OK : EXIT.RUNTIME;
}

function spawnSelfUpdate(
  plan: SelfUpdatePlan,
  runtime: Runtime,
  json: boolean,
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    if (!plan.bin) {
      reject(new AppError('E_SELF_UPDATE', `No executable upgrade command: ${plan.command ?? ''}`));
      return;
    }
    const child = spawn(plan.bin, plan.args, {
      cwd: runtime.cwd,
      env: runtime.env,
      stdio: json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      shell: runtime.platform === 'win32',
    });
    if (json) {
      child.stdout?.on('data', (chunk: Buffer) => runtime.stderr.write(chunk));
      child.stderr?.on('data', (chunk: Buffer) => runtime.stderr.write(chunk));
    }
    child.on('error', (err) => {
      reject(
        new AppError('E_SELF_UPDATE', `Failed to start upgrade command ${plan.command ?? plan.bin}: ${err.message}`, {
          exitCode: EXIT.RUNTIME,
          cause: err,
        }),
      );
    });
    child.on('close', (code, signal) => {
      if (code !== null) resolve(code);
      else resolve(signal ? 1 : 0);
    });
  });
}

/** Entry-point helper used by cli.ts. */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  return runCli(argv, createRuntime());
}
