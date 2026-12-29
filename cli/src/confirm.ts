import { createInterface } from 'node:readline/promises';
import { AppError, EXIT } from './errors.js';
import type { Runtime } from './runtime.js';

function cancelledError(): AppError {
  return new AppError('E_CANCELLED', '已取消操作，未写入任何文件', { exitCode: EXIT.INTERRUPTED });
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
  let aborted = false;
  const onSigint = (): void => {
    aborted = true;
    rl.close();
  };
  rl.on('SIGINT', onSigint);
  try {
    const answer = (await rl.question(`${message} ${hint} `)).trim().toLowerCase();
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
    '当前目录等于 $HOME，项目级与全局级将写入同一位置。仍要按项目级继续吗？',
    false,
  );
}
