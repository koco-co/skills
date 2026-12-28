import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  AGENTS,
  ALL_LOCATION_KINDS,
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
import {
  promptAgentsForInstall,
  promptConflicts,
  promptConfirm,
  promptExtraUninstallConfirm,
  promptHomeConfirm,
  promptInstallConfirm,
  promptUninstallConfirm,
  promptUninstallSkills,
  promptUpdateConfirm,
} from './interactive.js';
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
  formatPlanPreviewText,
  formatReportText,
  formatSelfText,
  installedRows,
  isConflictError,
} from './output.js';
import {
  buildInstallPlan,
  buildUninstallPlan,
  buildUpdatePlan,
} from './plan.js';
import { createRuntime, type Runtime } from './runtime.js';
import { buildSelfReport, detectSelfUpdate, type SelfUpdatePlan } from './self-update.js';
import { loadSnapshot } from './snapshot.js';
import { buildListRows } from './status.js';
import { configureColor } from './style.js';
import type {
  AgentId,
  JsonOutput,
  Plan,
  Scope,
  Snapshot,
  WriteCommand,
} from './types.js';
import { CLI_NAME, CLI_VERSION } from './version.js';

/** TUI degrades to text when the terminal is narrower than this. */
export const MIN_TUI_WIDTH = 40;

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
  let text = `错误: ${error.message}\n`;
  if (error.hint) text += `提示: ${error.hint}\n`;
  runtime.stderr.write(text);
  if (runtime.debug) {
    if (error.details) runtime.stderr.write(`调试信息: ${error.details}\n`);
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
    lines.push(`内置快照: ${payload.snapshot.commit}（${payload.snapshot.generatedAt}）`);
    lines.push(`Skill 数量: ${payload.snapshot.skillCount} 个`);
  } else {
    lines.push(`内置快照: 不可用（${payload.snapshotError ?? '未知错误'}）`);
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
  runtime.stderr.write('已取消操作，未写入任何文件。\n');
  return EXIT.INTERRUPTED;
}

function handlePromptError(runtime: Runtime, err: unknown, context: FailureContext): number {
  try {
    runTerminalRestore();
  } catch {
    // Terminal restore is best effort.
  }
  if (err instanceof AppError && err.code === 'E_CANCELLED') {
    runtime.stderr.write('已取消操作，未写入任何文件。\n');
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

  const scope: Scope = options.global ? 'global' : 'project';
  const baseContext: FailureContext = {
    command: options.command,
    json: options.json,
    dryRun: options.dryRun,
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
        options.positionals.length > 0;
      if (hasOtherOptions) {
        return reportFailure(
          runtime,
          new AppError('E_USAGE', '该选项需要配合具体命令使用', {
            exitCode: EXIT.USAGE,
            hint: '运行 `sk help` 查看可用命令',
          }),
          baseContext,
        );
      }
      if (options.json) {
        return reportFailure(
          runtime,
          new AppError('E_USAGE', '缺少命令', {
            exitCode: EXIT.USAGE,
            hint: '可用命令: install、uninstall、update、list、help、version',
          }),
          baseContext,
        );
      }
      if (!runtime.isTTY) {
        // Non-interactive without a command: print help and exit with usage code (requirement 6.7).
        emitHelp(runtime, helpPayload(null), false);
        runtime.stderr.write('非交互环境（非 TTY）下未指定命令；请运行 `sk install --yes` 等命令，或 `sk help` 查看用法。\n');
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
          new AppError('E_USAGE', `未知的帮助主题: ${topic}`, {
            exitCode: EXIT.USAGE,
            hint: `可用主题: ${HELP_TOPICS.join('、')}`,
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
  const rows = buildListRows(snapshot, env, ALL_LOCATION_KINDS);
  if (options.json) {
    const visible = options.installed ? installedRows(rows) : rows;
    runtime.stdout.write(`${JSON.stringify(buildListJson(visible, scope))}\n`);
    return EXIT.OK;
  }
  runtime.stdout.write(`${formatListText(snapshot, env, rows, options.installed)}\n`);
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
    force: options.force,
    yes: true,
  };

  // --json write commands are non-interactive and must opt in explicitly.
  if (json && !options.yes && !dryRun) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', '--json 用于写命令时必须同时指定 --yes 或 --dry-run', {
        exitCode: EXIT.USAGE,
        hint: `示例: ${equivalentCommand(command, options.agents, equivalentOptions)} --json`,
      }),
    );
  }

  if (!options.yes && !dryRun && !interactive) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', `非交互环境下执行 ${command} 需要 --yes 或 --dry-run`, {
        exitCode: EXIT.USAGE,
        hint: `等价命令: ${equivalentCommand(command, options.agents, equivalentOptions)}`,
      }),
    );
  }

  if (command === 'uninstall' && !interactive && options.skillNames.length === 0) {
    return fail(
      new AppError('E_USAGE', '非交互卸载必须使用 --skill 指定要卸载的 Skill', {
        exitCode: EXIT.USAGE,
        hint: `示例: ${equivalentCommand('uninstall', options.agents, equivalentOptions)}`,
      }),
    );
  }

  // cwd == HOME: project scope collides with the global directories.
  if (scope === 'project' && samePath(runtime.cwd, runtime.home, runtime.platform)) {
    if (dryRun) {
      runtime.stderr.write(
        '警告: 当前目录等于 $HOME，项目级与全局级路径相同；建议使用 -g 明确全局范围。\n',
      );
    } else if (interactive) {
      try {
        const accepted = await promptHomeConfirm();
        if (!accepted) return cancelled(runtime);
      } catch (err) {
        return handlePromptError(runtime, err, context);
      }
    } else {
      return fail(
        new AppError('E_CONFIRM_REQUIRED', '当前目录等于 $HOME，项目级与全局级路径相同，需要确认', {
          exitCode: EXIT.USAGE,
          hint: `请使用 -g 指定全局范围，或在交互式终端中确认。示例: ${equivalentCommand(command, options.agents, { ...equivalentOptions, global: true })}`,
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

  // Interactive selection: agents for install, skills for uninstall.
  let installAgents: AgentId[] | null = agentIds;
  let uninstallSkills: string[] | null =
    command === 'uninstall' && options.skillNames.length > 0 ? [...options.skillNames] : null;
  if (interactive) {
    try {
      if (command === 'install' && installAgents === null) {
        installAgents = await promptAgentsForInstall(env);
      }
      if (command === 'uninstall' && uninstallSkills === null) {
        const picked = await promptUninstallSkills(snapshot, env);
        if (picked.length === 0) {
          runtime.stdout.write('没有已安装的 Skill 可卸载。\n');
          return EXIT.OK;
        }
        uninstallSkills = picked;
      }
    } catch (err) {
      return handlePromptError(runtime, err, context);
    }
  }

  let plan: Plan;
  try {
    if (command === 'install') {
      plan = buildInstallPlan({
        snapshot,
        env,
        force: options.force,
        interactive,
        agentIds: installAgents,
        skillNames: options.skillNames.length > 0 ? options.skillNames : null,
      });
    } else if (command === 'uninstall') {
      plan = buildUninstallPlan({
        snapshot,
        env,
        force: options.force,
        interactive,
        agentIds,
        skillNames: uninstallSkills,
      });
    } else {
      plan = buildUpdatePlan({
        snapshot,
        env,
        force: options.force,
        interactive,
        agentIds,
        skillNames: options.skillNames.length > 0 ? options.skillNames : null,
      });
    }
  } catch (err) {
    return fail(toAppError(err));
  }

  for (const warning of plan.warnings) runtime.stderr.write(`警告: ${warning}\n`);

  if (interactive) {
    try {
      if (command === 'update' && plan.items.length === 0) {
        runtime.stdout.write(
          '所有已安装 Skill 均与内置版本一致（或尚未安装）。\n提示: 更新 CLI 本体请使用 sk update --self。\n',
        );
        return EXIT.OK;
      }
      runtime.stdout.write(`${formatPlanPreviewText(plan)}\n\n`);
      if (command === 'install') {
        const accepted = await promptInstallConfirm(plan);
        if (!accepted) return cancelled(runtime);
        const resolved = await promptConflicts(plan);
        if (resolved === 'cancelled') return cancelled(runtime);
      } else if (command === 'update') {
        const accepted = await promptUpdateConfirm(plan);
        if (!accepted) return cancelled(runtime);
      } else {
        const removals = plan.items.filter((item) => item.action === 'remove');
        if (removals.length > 0) {
          const accepted = await promptUninstallConfirm(plan);
          if (!accepted) return cancelled(runtime);
        }
        const resolved = await promptConflicts(plan);
        if (resolved === 'cancelled') return cancelled(runtime);
        const extras = plan.items.filter(
          (item) => item.action === 'remove' && item.requiresExtraConfirm,
        );
        if (extras.length > 0) {
          const accepted = await promptExtraUninstallConfirm(extras);
          if (!accepted) return cancelled(runtime);
        }
      }
    } catch (err) {
      return handlePromptError(runtime, err, context);
    }
  }

  let report: ExecutionReport;
  try {
    report = await executePlan(plan, { snapshot, env, dryRun });
  } catch (err) {
    if (err instanceof InterruptedError || isInterrupted()) {
      runtime.stderr.write('已中断，已清理临时目录并恢复原状。\n');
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
      '提示: 内容有差异的目标可使用 --force 覆盖（无效目标除外）；可先运行 --dry-run 预演。\n',
    );
  }
  return report.exitCode;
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
      new AppError('E_CONFIRM_REQUIRED', '--json 用于写命令时必须同时指定 --yes 或 --dry-run', {
        exitCode: EXIT.USAGE,
        hint: '示例: sk update --self --dry-run --json',
      }),
    );
  }
  if (!options.yes && !dryRun && !interactive) {
    return fail(
      new AppError('E_CONFIRM_REQUIRED', '非交互环境下执行 update --self 需要 --yes 或 --dry-run', {
        exitCode: EXIT.USAGE,
        hint: '等价命令: sk update --self --yes',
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
        `将执行升级命令替换当前 CLI 本体：\n  ${selfPlan.command}\n确认继续吗？`,
        false,
      );
      if (!accepted) {
        runtime.stderr.write('已取消操作，未执行升级。\n');
        return EXIT.INTERRUPTED;
      }
    } catch (err) {
      return handlePromptError(runtime, err, context);
    }
  }

  if (!json) runtime.stdout.write(`正在执行升级: ${selfPlan.command}\n`);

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
          new AppError('E_SELF_UPDATE', `升级命令失败（退出码 ${exitCode}）: ${selfPlan.command}`, {
            exitCode: EXIT.RUNTIME,
          })).toInfo(),
      ];
  const report = buildSelfReport(selfPlan, { dryRun: false, execute: exitCode === 0, exitCode });
  if (json) {
    runtime.stdout.write(`${JSON.stringify(buildSelfJson(report, { dryRun: false, errors }))}\n`);
  } else {
    runtime.stdout.write(`${formatSelfText(selfPlan, report)}\n`);
    for (const error of errors) runtime.stderr.write(`错误: ${error.message}\n`);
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
      reject(new AppError('E_SELF_UPDATE', `没有可执行的升级命令: ${plan.command ?? ''}`));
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
        new AppError('E_SELF_UPDATE', `无法启动升级命令 ${plan.command ?? plan.bin}: ${err.message}`, {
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
