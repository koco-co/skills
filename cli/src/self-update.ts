import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SelfUpdateReport } from './types.js';

export type SelfUpdateKind = 'npx' | 'global' | 'local' | 'unknown';
export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface SelfUpdateContext {
  /** Directory containing the installed CLI's dist folder. */
  moduleDir?: string;
  argv?: readonly string[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  cwd?: string;
}

export interface SelfUpdatePlan {
  kind: SelfUpdateKind;
  manager: PackageManager | null;
  /** Human readable upgrade command, or null when nothing can be suggested. */
  command: string | null;
  bin: string | null;
  args: string[];
  /** Whether the CLI can safely execute the upgrade itself. */
  supported: boolean;
  reason: string;
}

const PACKAGE_SPEC = '@koco-co/skills@latest';

export function defaultModuleDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function normalizedPath(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase();
}

function managerFromUserAgent(env: NodeJS.ProcessEnv): PackageManager | null {
  const ua = (env.npm_config_user_agent ?? '').toLowerCase();
  if (ua.startsWith('pnpm/')) return 'pnpm';
  if (ua.startsWith('yarn/')) return 'yarn';
  if (ua.startsWith('bun/')) return 'bun';
  if (ua.startsWith('npm/')) return 'npm';
  return null;
}

/** Detect how the CLI is currently being run (npx / global / local project / unknown). */
export function detectSelfUpdate(ctx: SelfUpdateContext = {}): SelfUpdatePlan {
  const env = ctx.env ?? process.env;
  const argv = ctx.argv ?? process.argv;
  const moduleDir = normalizedPath(ctx.moduleDir ?? defaultModuleDir());
  const npmExecPath = normalizedPath(env.npm_execpath ?? '');

  const isNpx =
    env.npm_command === 'exec' ||
    npmExecPath.includes('_npx') ||
    argv.some((arg) => /[\\/]_npx[\\/]/i.test(arg));

  if (isNpx) {
    return {
      kind: 'npx',
      manager: 'npm',
      command: `npx @koco-co/skills@latest`,
      bin: null,
      args: [],
      supported: false,
      reason: 'Running via npx; cannot self-update in place. Run the command above to get the latest version.',
    };
  }

  const underNodeModules = moduleDir.includes('/node_modules/');
  const isPnpmGlobal = moduleDir.includes('/pnpm/global/');
  const isYarnGlobal = moduleDir.includes('/yarn/global/');
  const isBunGlobal = moduleDir.includes('/.bun/install/global/');
  const isNpmGlobal =
    underNodeModules &&
    (moduleDir.includes('/lib/node_modules/') ||
      moduleDir.includes('/appdata/roaming/npm/node_modules/') ||
      moduleDir.includes('/npm-global/node_modules/') ||
      moduleDir.includes('/program files/nodejs/node_modules/') ||
      moduleDir.includes('/prefix/lib/node_modules/') ||
      moduleDir.includes('/.npm-global/lib/node_modules/'));

  if (isPnpmGlobal) {
    return {
      kind: 'global',
      manager: 'pnpm',
      command: `pnpm add -g ${PACKAGE_SPEC}`,
      bin: 'pnpm',
      args: ['add', '-g', PACKAGE_SPEC],
      supported: true,
      reason: 'Detected global pnpm installation.',
    };
  }
  if (isYarnGlobal) {
    return {
      kind: 'global',
      manager: 'yarn',
      command: `yarn global add ${PACKAGE_SPEC}`,
      bin: 'yarn',
      args: ['global', 'add', PACKAGE_SPEC],
      supported: true,
      reason: 'Detected global yarn installation.',
    };
  }
  if (isBunGlobal) {
    return {
      kind: 'global',
      manager: 'bun',
      command: `bun add -g ${PACKAGE_SPEC}`,
      bin: 'bun',
      args: ['add', '-g', PACKAGE_SPEC],
      supported: true,
      reason: 'Detected global bun installation.',
    };
  }
  if (isNpmGlobal) {
    return {
      kind: 'global',
      manager: 'npm',
      command: `npm install -g ${PACKAGE_SPEC}`,
      bin: 'npm',
      args: ['install', '-g', PACKAGE_SPEC],
      supported: true,
      reason: 'Detected global npm installation.',
    };
  }

  if (underNodeModules) {
    const manager = managerFromUserAgent(env) ?? (npmExecPath.includes('pnpm') ? 'pnpm' : npmExecPath.includes('yarn') ? 'yarn' : npmExecPath.includes('bun') ? 'bun' : 'npm');
    const argsByManager: Record<PackageManager, { bin: string; args: string[]; command: string }> = {
      npm: { bin: 'npm', args: ['install', PACKAGE_SPEC], command: `npm install ${PACKAGE_SPEC}` },
      pnpm: { bin: 'pnpm', args: ['add', PACKAGE_SPEC], command: `pnpm add ${PACKAGE_SPEC}` },
      yarn: { bin: 'yarn', args: ['add', PACKAGE_SPEC], command: `yarn add ${PACKAGE_SPEC}` },
      bun: { bin: 'bun', args: ['add', PACKAGE_SPEC], command: `bun add ${PACKAGE_SPEC}` },
    };
    const chosen = argsByManager[manager];
    return {
      kind: 'local',
      manager,
      command: chosen.command,
      bin: chosen.bin,
      args: chosen.args,
      supported: true,
      reason: `Detected local project dependency (${manager}); updating affects only this project.`,
    };
  }

  const uaManager = managerFromUserAgent(env);
  const fallbackCommand =
    uaManager === 'pnpm'
      ? `pnpm add -g ${PACKAGE_SPEC}`
      : uaManager === 'yarn'
        ? `yarn global add ${PACKAGE_SPEC}`
        : uaManager === 'bun'
          ? `bun add -g ${PACKAGE_SPEC}`
          : `npm install -g ${PACKAGE_SPEC}`;

  return {
    kind: 'unknown',
    manager: uaManager,
    command: fallbackCommand,
    bin: null,
    args: [],
    supported: false,
    reason: 'Could not determine installation method (possibly running from source/dev); run the upgrade command manually.',
  };
}

export interface SelfUpdateRunOptions {
  dryRun: boolean;
  execute: boolean;
  /** Child process exit code; null when print-only or dry-run. */
  exitCode?: number | null;
}

export function buildSelfReport(plan: SelfUpdatePlan, options: SelfUpdateRunOptions): SelfUpdateReport {
  const executed = options.execute && plan.supported && !options.dryRun;
  let message: string;
  if (options.dryRun) {
    message = plan.supported ? `Would run: ${plan.command}` : `${plan.reason} Upgrade command: ${plan.command}`;
  } else if (executed) {
    const code = options.exitCode ?? 0;
    message = code === 0 ? `Executed: ${plan.command}` : `Upgrade command failed (exit ${code}): ${plan.command}`;
  } else if (plan.supported) {
    message = `Skipped upgrade (confirmation required): ${plan.command}`;
  } else {
    message = `${plan.reason} Upgrade command: ${plan.command}`;
  }
  return {
    kind: plan.kind,
    manager: plan.manager,
    command: plan.command,
    executed,
    exitCode: executed ? (options.exitCode ?? null) : null,
    message,
  };
}

/** Human-readable text for `sk update --self[--dry-run]`. */
export function formatSelfText(plan: SelfUpdatePlan, report: SelfUpdateReport): string {
  const lines: string[] = [];
  lines.push(report.executed ? 'CLI Self-Update' : 'CLI Self-Update Plan');
  lines.push(`Install mode: ${describeKind(plan.kind)}${plan.manager ? ` (${plan.manager})` : ''}`);
  if (plan.command) lines.push(`${report.executed ? 'Command' : 'Upgrade command'}: ${plan.command}`);
  lines.push(plan.reason);
  if (report.executed) lines.push(`Result: ${report.exitCode === 0 ? 'succeeded' : `failed (exit ${report.exitCode ?? '?'})`}`);
  else if (!plan.supported) lines.push('Note: automatic upgrade was not run; execute the command above manually.');
  return lines.join('\n');
}

function describeKind(kind: SelfUpdateKind): string {
  switch (kind) {
    case 'npx':
      return 'npx (ephemeral)';
    case 'global':
      return 'global install';
    case 'local':
      return 'local project dependency';
    default:
      return 'source/dev or unknown';
  }
}
