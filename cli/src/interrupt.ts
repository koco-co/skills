import { existsSync, lstatSync, renameSync } from 'node:fs';
import { AppError, EXIT } from './errors.js';
import { safeRemoveTreeSync } from './fs-tree.js';

/**
 * Registry of in-flight filesystem operations, used by the interrupt handler to leave the
 * filesystem in a consistent state: temporary directories are removed and backups restored.
 */
const temps = new Set<string>();
/** backup path -> original target path */
const backups = new Map<string, string>();
const terminalRestoreHooks = new Set<() => void>();
let interrupted = false;

export class InterruptedError extends AppError {
  constructor(signal: string = 'SIGINT') {
    super('E_INTERRUPTED', `Operation interrupted (${signal})`, { exitCode: EXIT.INTERRUPTED });
    this.name = 'InterruptedError';
  }
}

export function markInterrupted(_signal: string = 'SIGINT'): void {
  interrupted = true;
}

export function isInterrupted(): boolean {
  return interrupted;
}

export function resetInterruptState(): void {
  interrupted = false;
  temps.clear();
  backups.clear();
  terminalRestoreHooks.clear();
}

export function registerTempDir(dir: string): void {
  temps.add(dir);
}

export function unregisterTempDir(dir: string): void {
  temps.delete(dir);
}

export function registerBackup(target: string, backup: string): void {
  backups.set(backup, target);
}

export function unregisterBackup(backup: string): void {
  backups.delete(backup);
}

export function registerTerminalRestore(hook: () => void): () => void {
  terminalRestoreHooks.add(hook);
  return () => terminalRestoreHooks.delete(hook);
}

export function runTerminalRestore(): void {
  for (const hook of [...terminalRestoreHooks]) {
    try {
      hook();
    } catch {
      // Terminal restoration must never mask the interrupt.
    }
  }
}

/**
 * Synchronously clean up all registered operations. Safe to call multiple times and from a
 * signal handler. Never throws.
 */
export function cleanupActiveOperationsSync(): void {
  for (const dir of [...temps]) {
    safeRemoveTreeSync(dir);
    temps.delete(dir);
  }
  for (const [backup, target] of [...backups]) {
    try {
      if (!existsSync(backup)) {
        backups.delete(backup);
        continue;
      }
      if (existsSync(target)) safeRemoveTreeSync(target);
      renameSync(backup, target);
    } catch {
      // Best effort: leave the backup in place rather than deleting user data.
    } finally {
      backups.delete(backup);
    }
  }
}

/** Snapshot of the registry for tests. */
export function activeOperationSnapshot(): { temps: string[]; backups: Array<[string, string]> } {
  return { temps: [...temps], backups: [...backups.entries()] };
}

export function targetExists(target: string): boolean {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}
