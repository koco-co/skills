import process from 'node:process';
import {
  AGENTS,
  agentScopedLocationKinds,
  isAgentDetected,
  type ScopeEnv,
} from '../agents.js';
import {
  equivalentCommand,
  validateAgentIds,
  type ParsedOptions,
} from '../args.js';
import { promptHomeConfirm } from '../confirm.js';
import { AppError, EXIT } from '../errors.js';
import { executePlan, type ExecutionReport } from '../executor.js';
import { InterruptedError, isInterrupted } from '../interrupt.js';
import {
  buildReportJson,
  errorKind,
  formatErrorLine,
  formatReportText,
  isConflictError,
} from '../output.js';
import {
  buildInstallPlan,
  buildUninstallPlan,
  buildUpdatePlan,
  resolveSkillSelection,
} from '../plan.js';
import { scopeEnvFor, type Runtime } from '../runtime.js';
import { loadSnapshot } from '../snapshot.js';
import type { TuiContext, TuiState } from '../tui/state.js';
import type { AgentId, Plan, Scope, Snapshot, WriteCommand } from '../types.js';
import { CLI_VERSION } from '../version.js';
import { runSelfUpdate } from './self-update.js';
import {
  cancelled,
  handlePromptError,
  reportFailure,
  samePath,
  toAppError,
  type FailureContext,
} from './shared.js';

export async function runWriteCommand(options: ParsedOptions, runtime: Runtime): Promise<number> {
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
  const { runTui } = await import('../tui/app.js');
  const {
    defaultInstallSelection,
    uninstallChoices,
    uninstallLocationKinds,
    updateChoices,
  } = await import('../tui/state.js');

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
