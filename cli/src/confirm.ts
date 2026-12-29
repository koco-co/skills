import { createInterface } from 'node:readline/promises';
import { AppError, EXIT } from './errors.js';
import type { Runtime } from './runtime.js';

function cancelledError(): AppError {
  return new AppError('E_CANCELLED', 'Cancelled; no files were written', { exitCode: EXIT.INTERRUPTED });
}

/**
 * Minimal zero-dependency inline `[y/N]` / `[Y/n]` prompt for confirmations
 * outside the full-screen TUI (e.g. cwd == $HOME and `update --self`).
 */
export async function promptConfirm(
  runtime: Runtime,
  message: string,
  defaultValue = false,
): Promise<boolean> {
  const hint = defaultValue ? '[Y/n]' : '[y/N]';
  const rl = createInterface({
    input: runtime.stdin,
    output: runtime.stdout,
    terminal: runtime.isTTY,
  });
  const controller = new AbortController();
  let aborted = false;
  const onSigint = (): void => {
    aborted = true;
    controller.abort();
    rl.close();
  };
  rl.on('SIGINT', onSigint);
  try {
    const answer = (
      await rl.question(`${message} ${hint} `, { signal: controller.signal })
    ).trim().toLowerCase();
    if (aborted) throw cancelledError();
    if (answer === '') return defaultValue;
    return answer === 'y' || answer === 'yes';
  } catch (err) {
    if (aborted || (err as { code?: string } | null)?.code === 'ABORT_ERR') {
      throw cancelledError();
    }
    throw err;
  } finally {
    rl.off('SIGINT', onSigint);
    rl.close();
  }
}

export async function promptHomeConfirm(runtime: Runtime): Promise<boolean> {
  return promptConfirm(
    runtime,
    'Current directory is $HOME; project and global scopes resolve to the same path. Continue as project scope?',
    false,
  );
}
