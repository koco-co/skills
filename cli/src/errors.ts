import type { ErrorInfo } from './types.js';

export const EXIT = {
  OK: 0,
  FAILURE: 1,
  /** Alias used for runtime failures. */
  RUNTIME: 1,
  USAGE: 2,
  CONFLICT: 3,
  INTERRUPTED: 130,
} as const;

export type AppErrorCode =
  | 'E_USAGE'
  | 'E_UNKNOWN_COMMAND'
  | 'E_UNKNOWN_SKILL'
  | 'E_UNKNOWN_GROUP'
  | 'E_UNKNOWN_AGENT'
  | 'E_OPTION_CONFLICT'
  | 'E_CONFIRM_REQUIRED'
  | 'E_CONFLICT'
  | 'E_INVALID_TARGET'
  | 'E_SNAPSHOT'
  | 'E_INTERRUPTED'
  | 'E_CANCELLED'
  | 'E_SELF_UPDATE'
  | 'E_PREFLIGHT'
  | 'E_DUPLICATE_SKILL'
  | 'E_IO';

export interface AppErrorOptions {
  exitCode?: number;
  skill?: string | null;
  path?: string | null;
  details?: string;
  cause?: unknown;
  /** Actionable hint printed after the error message. */
  hint?: string;
}

export class AppError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly skill: string | null;
  readonly path: string | null;
  readonly details?: string;
  readonly hint?: string;

  constructor(code: AppErrorCode | string, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.exitCode = options.exitCode ?? defaultExitCode(code);
    this.skill = options.skill ?? null;
    this.path = options.path ?? null;
    this.details = options.details;
    this.hint = options.hint;
  }

  toInfo(): ErrorInfo {
    return { code: this.code, message: this.message, skill: this.skill, path: this.path };
  }
}

export function defaultExitCode(code: string): number {
  switch (code) {
    case 'E_USAGE':
    case 'E_UNKNOWN_COMMAND':
    case 'E_UNKNOWN_SKILL':
    case 'E_UNKNOWN_GROUP':
    case 'E_UNKNOWN_AGENT':
    case 'E_OPTION_CONFLICT':
    case 'E_CONFIRM_REQUIRED':
    case 'E_DUPLICATE_SKILL':
      return EXIT.USAGE;
    case 'E_CONFLICT':
    case 'E_INVALID_TARGET':
      return EXIT.CONFLICT;
    case 'E_INTERRUPTED':
    case 'E_CANCELLED':
      return EXIT.INTERRUPTED;
    default:
      return EXIT.FAILURE;
  }
}

const FS_MESSAGES: Record<string, string> = {
  EACCES: 'Permission denied',
  EPERM: 'Permission denied',
  EBUSY: 'Resource busy',
  EMFILE: 'Too many open files',
  ENFILE: 'Too many open files',
  ENOSPC: 'No space left on device',
  EROFS: 'Read-only file system',
  ENOENT: 'Path does not exist',
  ENOTDIR: 'Not a directory',
  EEXIST: 'Target already exists',
  ENOTEMPTY: 'Directory not empty',
  EISDIR: 'Is a directory',
  EXDEV: 'Cross-device link not permitted',
  EIO: 'Disk I/O error',
  EINVAL: 'Invalid argument',
};

export interface FsErrorDescription {
  code: string;
  message: string;
}

/**
 * Turn a Node filesystem/exec error into a stable, path-free error description.
 * Never includes stack traces or environment variables.
 */
export function describeFsError(err: unknown): FsErrorDescription {
  const e = err as NodeJS.ErrnoException & { skAttempts?: number };
  const rawCode = typeof e?.code === 'string' ? e.code : '';
  const code = rawCode && /^E[A-Z0-9_]+$/.test(rawCode) ? rawCode : 'E_IO';
  const human = FS_MESSAGES[code] ?? 'Operation failed';
  const attempts = typeof e?.skAttempts === 'number' ? e.skAttempts : 0;
  const message = attempts > 0 ? `${code}: ${human} (retried ${attempts} times)` : `${code}: ${human}`;
  return { code, message };
}

export function errorInfoFromUnknown(
  err: unknown,
  fallback: { code?: string; message?: string; skill?: string | null; path?: string | null; debug?: boolean } = {},
): ErrorInfo {
  if (err instanceof AppError) {
    return err.toInfo();
  }
  const fs = describeFsError(err);
  const raw = err instanceof Error ? err.message : '';
  const debug = fallback.debug ?? process.env.SK_DEBUG === '1';
  const baseMessage = fs.code === 'E_IO' && fallback.message ? `${fs.code}: ${fallback.message}` : fs.message;
  return {
    code: fs.code === 'E_IO' && fallback.code ? fallback.code : fs.code,
    message: debug && raw ? `${baseMessage} (${raw})` : baseMessage,
    skill: fallback.skill ?? null,
    path: fallback.path ?? null,
  };
}
