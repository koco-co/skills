import { spawn } from 'node:child_process';
import process from 'node:process';
import type { ParsedOptions } from '../args.js';
import { promptConfirm } from '../confirm.js';
import { AppError, EXIT } from '../errors.js';
import { buildSelfJson, formatSelfText } from '../output.js';
import type { Runtime } from '../runtime.js';
import { buildSelfReport, detectSelfUpdate, type SelfUpdatePlan } from '../self-update.js';
import { handlePromptError, reportFailure, toAppError, type FailureContext } from './shared.js';

export async function runSelfUpdate(options: ParsedOptions, runtime: Runtime): Promise<number> {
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
