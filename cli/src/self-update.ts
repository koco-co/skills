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
  const userAgent = (env.npm_config_user_agent ?? '').toLowerCase();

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
      reason: '当前通过 npx 临时运行，无法原地升级；请运行上面的命令获取最新版本。',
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
      moduleDir.includes('/npm/node_modules/') ||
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
      reason: '当前为 pnpm 全局安装。',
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
      reason: '当前为 yarn 全局安装。',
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
      reason: '当前为 bun 全局安装。',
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
      reason: '当前为 npm 全局安装。',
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
      reason: `当前为项目本地依赖（${manager}），升级只影响该项目。`,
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
    reason: '无法判断当前安装方式（可能为源码/开发环境运行），请手动运行升级命令。',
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
    message = plan.supported ? `将执行: ${plan.command}` : `${plan.reason} 升级命令: ${plan.command}`;
  } else if (executed) {
    const code = options.exitCode ?? 0;
    message = code === 0 ? `已执行: ${plan.command}` : `升级命令失败（退出码 ${code}）: ${plan.command}`;
  } else if (plan.supported) {
    message = `未执行升级（需确认）: ${plan.command}`;
  } else {
    message = `${plan.reason} 升级命令: ${plan.command}`;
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
  lines.push(report.executed ? '自更新 CLI' : report.executed === false && report.exitCode !== null ? '自更新 CLI' : '自更新 CLI 计划');
  lines.push(`当前运行方式: ${describeKind(plan.kind)}${plan.manager ? `（${plan.manager}）` : ''}`);
  if (plan.command) lines.push(`${report.executed ? '执行命令' : '升级命令'}: ${plan.command}`);
  lines.push(plan.reason);
  if (report.executed) lines.push(`结果: ${report.exitCode === 0 ? '升级成功' : `失败（退出码 ${report.exitCode ?? '?'}）`}`);
  else if (!plan.supported) lines.push('说明: 未执行自动升级，请手动运行上述命令。');
  return lines.join('\n');
}

export function describeKind(kind: SelfUpdateKind): string {
  switch (kind) {
    case 'npx':
      return 'npx 临时运行';
    case 'global':
      return '全局安装';
    case 'local':
      return '项目本地依赖';
    default:
      return '源码/开发或未知方式';
  }
}
