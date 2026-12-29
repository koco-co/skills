import os from 'node:os';
import process from 'node:process';
import type { ScopeEnv } from './agents.js';
import type { Scope } from './types.js';

/** Everything a command needs from the outside world. Injected for tests. */
export interface Runtime {
  argv: readonly string[];
  cwd: string;
  home: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
  /** Override for the built-in snapshot directory (tests / embedding). */
  assetsDir?: string;
  /** True only when both stdin and stdout are TTYs. */
  isTTY: boolean;
  debug: boolean;
}

export function createRuntime(overrides: Partial<Runtime> = {}): Runtime {
  const env = overrides.env ?? process.env;
  const stdin = overrides.stdin ?? process.stdin;
  const stdout = overrides.stdout ?? process.stdout;
  const stderr = overrides.stderr ?? process.stderr;
  return {
    argv: overrides.argv ?? process.argv.slice(2),
    cwd: overrides.cwd ?? process.cwd(),
    home: overrides.home ?? os.homedir(),
    env,
    platform: overrides.platform ?? process.platform,
    stdin,
    stdout,
    stderr,
    assetsDir: overrides.assetsDir,
    isTTY: overrides.isTTY ?? Boolean(stdin.isTTY && stdout.isTTY),
    debug: overrides.debug ?? env.SK_DEBUG === '1',
  };
}

export function scopeEnvFor(runtime: Runtime, scope: Scope): ScopeEnv {
  return {
    scope,
    cwd: runtime.cwd,
    home: runtime.home,
    xdgConfigHome: runtime.env.XDG_CONFIG_HOME,
    env: runtime.env,
  };
}
