import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { CommandName } from '../args.js';
import { AppError, EXIT, type AppErrorCode } from '../errors.js';
import { runTerminalRestore } from '../interrupt.js';
import { buildErrorJson } from '../output.js';
import type { Runtime } from '../runtime.js';
import type { Scope } from '../types.js';

export function toAppError(err: unknown, fallbackCode: AppErrorCode | string = 'E_INTERNAL'): AppError {
  if (err instanceof AppError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(fallbackCode, message, {
    exitCode: EXIT.RUNTIME,
    details: err instanceof Error ? err.stack : undefined,
    cause: err,
  });
}

export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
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

export interface FailureContext {
  command: CommandName | null;
  json: boolean;
  dryRun: boolean;
  scope: Scope;
}

export function reportFailure(runtime: Runtime, error: AppError, context: FailureContext): number {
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


export function cancelled(runtime: Runtime): number {
  runtime.stderr.write('Cancelled; no files were written.\n');
  return EXIT.INTERRUPTED;
}

export function handlePromptError(runtime: Runtime, err: unknown, context: FailureContext): number {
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
