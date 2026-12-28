import { randomBytes } from 'node:crypto';
import { constants as fsConstants, existsSync, lstatSync } from 'node:fs';
import { access, chmod, lstat, mkdir, mkdtemp, rename as fsRename } from 'node:fs/promises';
import path from 'node:path';
import { displayPath } from './agents.js';
import type { ScopeEnv } from './agents.js';
import { AppError, EXIT, errorInfoFromUnknown } from './errors.js';
import { copySnapshotEntries, removeTree, safeRemoveTreeSync, walkTreeSync } from './fs-tree.js';
import {
  InterruptedError,
  cleanupActiveOperationsSync,
  isInterrupted,
  registerBackup,
  registerTempDir,
  unregisterBackup,
  unregisterTempDir,
} from './interrupt.js';
import { inspectTarget } from './status.js';
import type {
  DiffCounts,
  ErrorInfo,
  Plan,
  PlanItem,
  ResultAction,
  ResultItem,
  SkillManifest,
  Snapshot,
  WriteCommand,
} from './types.js';

/** Up to 3 retries (4 attempts) for transient rename errors. */
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [50, 100, 200];

const TRANSIENT_RENAME_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE']);
const CONFLICT_CODES = new Set(['E_CONFLICT', 'E_INVALID_TARGET']);
const USAGE_CODES = new Set([
  'E_USAGE',
  'E_UNKNOWN_COMMAND',
  'E_UNKNOWN_SKILL',
  'E_UNKNOWN_AGENT',
  'E_OPTION_CONFLICT',
  'E_CONFIRM_REQUIRED',
  'E_DUPLICATE_SKILL',
]);

export function isTransientFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' && TRANSIENT_RENAME_CODES.has(code);
}

export function isConflictCode(code: string): boolean {
  return CONFLICT_CODES.has(code);
}

/** Exit code derived from collected error infos (failure > conflict > interrupt > usage > ok). */
export function exitCodeForErrors(errors: readonly ErrorInfo[]): number {
  let conflict = false;
  for (const error of errors) {
    if (CONFLICT_CODES.has(error.code)) {
      conflict = true;
      continue;
    }
    if (error.code === 'E_INTERRUPTED' || error.code === 'E_CANCELLED') return EXIT.INTERRUPTED;
    if (USAGE_CODES.has(error.code)) return EXIT.USAGE;
    return EXIT.FAILURE;
  }
  return conflict ? EXIT.CONFLICT : EXIT.OK;
}

export interface RenameOptions {
  retryDelaysMs?: readonly number[];
  rename?: (from: string, to: string) => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Rename with bounded retries and fixed delays for transient sharing/permission errors.
 * ENOSPC/EROFS and other fatal errors are never retried.
 */
export async function renameWithRetry(from: string, to: string, options: RenameOptions = {}): Promise<void> {
  const renameImpl = options.rename ?? fsRename;
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let attempt = 0;
  for (;;) {
    try {
      await renameImpl(from, to);
      return;
    } catch (err) {
      if (!isTransientFsError(err) || attempt >= delays.length) {
        if (attempt > 0 && err && typeof err === 'object') {
          try {
            (err as { skAttempts?: number }).skAttempts = attempt;
          } catch {
            // ignore frozen error objects
          }
        }
        throw err;
      }
      const delay = delays[attempt] ?? 0;
      attempt++;
      await sleep(delay);
    }
  }
}

function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted || isInterrupted()) {
    const reason = signal?.reason;
    throw new InterruptedError(typeof reason === 'string' && reason ? reason : 'SIGINT');
  }
}

function uniqueSibling(target: string, tag: string): string {
  const parent = path.dirname(target);
  const base = path.basename(target);
  for (let i = 0; i < 100; i++) {
    const suffix = `${process.pid.toString(36)}-${randomBytes(4).toString('hex')}`;
    const candidate = path.join(parent, `.${base}.sk-${tag}-${suffix}`);
    if (!existsSync(candidate)) return candidate;
  }
  throw new AppError('E_IO', '无法生成唯一的临时名称', { path: target });
}

async function safeRemove(target: string, removeImpl?: (dir: string) => Promise<void>): Promise<void> {
  try {
    await (removeImpl ?? removeTree)(target);
  } catch {
    safeRemoveTreeSync(target);
  }
}

async function cleanupBackup(backup: string, removeImpl?: (dir: string) => Promise<void>): Promise<void> {
  try {
    await (removeImpl ?? removeTree)(backup);
  } catch {
    // Best effort: a leftover backup is preferable to failing a successful operation.
    safeRemoveTreeSync(backup);
  }
}

async function checkWritableDir(dir: string, item: PlanItem, env: ScopeEnv, what: string): Promise<ErrorInfo | null> {
  try {
    await access(dir, fsConstants.W_OK | fsConstants.X_OK);
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    const display = displayPath(dir, env);
    return {
      code: 'E_PERMISSION',
      message: `${what}: ${display}（${code === 'ENOENT' ? '路径不存在' : '无写入权限'}）`,
      skill: item.skill,
      path: display,
    };
  }
}

/** Check that a fresh install can create the target: parent chain must be real directories & writable. */
async function checkInstallParent(item: PlanItem, env: ScopeEnv): Promise<ErrorInfo | null> {
  let current = path.dirname(item.targetPath);
  for (;;) {
    let st;
    try {
      st = await lstat(current);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        const up = path.dirname(current);
        if (up === current) {
          return { code: 'E_PERMISSION', message: `无法创建目录: ${displayPath(current, env)}`, skill: item.skill, path: displayPath(current, env) };
        }
        current = up;
        continue;
      }
      return {
        code: 'E_PERMISSION',
        message: `无法访问目录: ${displayPath(current, env)}（${code === 'EACCES' || code === 'EPERM' ? '无写入权限' : String(code)}）`,
        skill: item.skill,
        path: displayPath(current, env),
      };
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return {
        code: 'E_PERMISSION',
        message: `无法创建目录: ${displayPath(current, env)} 不是目录（或为符号链接）`,
        skill: item.skill,
        path: displayPath(current, env),
      };
    }
    return checkWritableDir(current, item, env, '无法写入目录');
  }
}

/** Check that an existing target tree and its parent can be renamed/removed. */
async function checkExistingTargetWritable(item: PlanItem, env: ScopeEnv): Promise<ErrorInfo | null> {
  const parentError = await checkWritableDir(path.dirname(item.targetPath), item, env, '无法写入父目录');
  if (parentError) return parentError;
  let entries;
  try {
    entries = walkTreeSync(item.targetPath, { checkExec: false });
  } catch (err) {
    return errorInfoFromUnknown(err, { skill: item.skill, path: item.displayPath });
  }
  const dirs = [item.targetPath, ...entries.filter((entry) => entry.type === 'dir').map((entry) => entry.abs)];
  for (const dir of dirs) {
    const error = await checkWritableDir(dir, item, env, '无法修改目标目录');
    if (error) return error;
  }
  return null;
}

export interface PrecheckResult {
  ok: boolean;
  failures: Map<PlanItem, ErrorInfo>;
  manifests: Map<string, SkillManifest>;
}

/**
 * Validate every actionable item before any write: fresh target status, snapshot assets,
 * conflicts and directory permissions. Never mutates the filesystem.
 */
export async function precheckPlan(
  plan: Plan,
  options: { snapshot: Snapshot; env: ScopeEnv },
): Promise<PrecheckResult> {
  const { snapshot, env } = options;
  const failures = new Map<PlanItem, ErrorInfo>();
  const manifests = new Map<string, SkillManifest>();
  for (const item of plan.items) {
    if (item.action !== 'install' && item.action !== 'update' && item.action !== 'remove') continue;
    let manifest: SkillManifest | undefined;
    try {
      manifest = snapshot.manifest(snapshot.getSkill(item.skill)!);
      manifests.set(item.skill, manifest);
    } catch (err) {
      failures.set(
        item,
        errorInfoFromUnknown(err, { skill: item.skill, path: item.displayPath, code: 'E_SNAPSHOT', message: '内置快照资源不可用' }),
      );
      continue;
    }
    const fresh = inspectTarget(snapshot.getSkill(item.skill)!, manifest, item.targetPath);
    if (item.action === 'install') {
      if (item.overwrite) {
        if (fresh.status === 'invalid') {
          failures.set(item, {
            code: 'E_INVALID_TARGET',
            message: `目标无效：${invalidReason(fresh.reason)}，--force 也不会覆盖`,
            skill: item.skill,
            path: item.displayPath,
          });
          continue;
        }
        if (fresh.status !== 'missing') {
          const error = await checkExistingTargetWritable(item, env);
          if (error) failures.set(item, error);
        } else {
          const error = await checkInstallParent(item, env);
          if (error) failures.set(item, error);
        }
      } else {
        if (fresh.status === 'invalid') {
          failures.set(item, {
            code: 'E_INVALID_TARGET',
            message: `目标无效：${invalidReason(fresh.reason)}，不会写入`,
            skill: item.skill,
            path: item.displayPath,
          });
          continue;
        }
        if (fresh.status !== 'missing') {
          failures.set(item, {
            code: 'E_CONFLICT',
            message: `目标在计划生成后发生变化（${displayPath(item.targetPath, env)}），未使用 --force`,
            skill: item.skill,
            path: item.displayPath,
          });
          continue;
        }
        const error = await checkInstallParent(item, env);
        if (error) failures.set(item, error);
      }
    } else if (item.action === 'update') {
      if (fresh.status === 'missing' || fresh.status === 'invalid' || fresh.skillName !== item.skill) {
        failures.set(item, {
          code: 'E_CONFLICT',
          message: `目标在计划生成后发生变化（${displayPath(item.targetPath, env)}），无法更新`,
          skill: item.skill,
          path: item.displayPath,
        });
        continue;
      }
      const error = await checkExistingTargetWritable(item, env);
      if (error) failures.set(item, error);
    } else if (item.action === 'remove') {
      if (fresh.status === 'missing') {
        failures.set(item, {
          code: 'E_CONFLICT',
          message: `目标在计划生成后已不存在（${displayPath(item.targetPath, env)}），无法卸载`,
          skill: item.skill,
          path: item.displayPath,
        });
        continue;
      }
      if (fresh.status === 'invalid' || fresh.skillName !== item.skill) {
        failures.set(item, {
          code: 'E_INVALID_TARGET',
          message: `目标已变化，不是本仓库的 Skill 目录，不会删除`,
          skill: item.skill,
          path: item.displayPath,
        });
        continue;
      }
      const error = await checkExistingTargetWritable(item, env);
      if (error) failures.set(item, error);
    }
  }
  return { ok: failures.size === 0, failures, manifests };
}

function invalidReason(reason: string | undefined): string {
  switch (reason) {
    case 'symlink':
      return '目标是符号链接';
    case 'not-directory':
      return '目标不是目录';
    case 'missing-skill-md':
      return '缺少 SKILL.md';
    case 'invalid-skill-md':
      return 'SKILL.md 缺少可解析的 name';
    case 'unreadable':
      return '目标无法读取';
    default:
      return '目标无效';
  }
}

export type ExecEvent =
  | { type: 'item-start'; item: PlanItem; index: number; total: number }
  | { type: 'copy'; item: PlanItem; rel: string; index: number; total: number }
  | { type: 'item-finish'; item: PlanItem; result: ResultItem };

export interface ExecuteHooks {
  /** Called before each actionable item is executed (after precheck). May throw to inject failures. */
  beforeItem?: (item: PlanItem, index: number, total: number) => void | Promise<void>;
  /** Called after a file has been copied to the temporary directory. May throw/abort. */
  beforeCopyFile?: (item: PlanItem, rel: string, index: number, total: number) => void | Promise<void>;
}

export interface ExecuteOptions {
  snapshot: Snapshot;
  env: ScopeEnv;
  dryRun?: boolean;
  signal?: AbortSignal;
  hooks?: ExecuteHooks;
  onEvent?: (event: ExecEvent) => void;
  retryDelaysMs?: readonly number[];
  rename?: (from: string, to: string) => Promise<void>;
  removeTreeImpl?: (target: string) => Promise<void>;
}

export interface ExecutionReport {
  command: WriteCommand;
  ok: boolean;
  dryRun: boolean;
  scope: Plan['scope'];
  results: ResultItem[];
  errors: ErrorInfo[];
  exitCode: number;
  plan: Plan;
}

function baseResult(item: PlanItem): ResultItem {
  return {
    skill: item.skill,
    group: item.group,
    agent: item.agent,
    locationKind: item.locationKind,
    targetPath: item.targetPath,
    displayPath: item.displayPath,
    dirDisplay: item.dirDisplay,
    action: 'skipped',
    status: item.status,
    counts: item.counts ? { ...item.counts } : undefined,
  };
}

function nonActionableResult(item: PlanItem): ResultItem {
  const result = baseResult(item);
  if (item.action === 'conflict') {
    result.action = 'conflict';
    result.error = {
      code: item.conflictCode ?? 'E_CONFLICT',
      message: item.conflictMessage ?? '目标冲突',
      skill: item.skill,
      path: item.displayPath,
    };
    return result;
  }
  // skip (including conflicts the user explicitly chose to skip in interactive mode)
  result.action = 'skipped';
  result.reason = item.skippedConflict ? 'conflict-skipped' : item.skipReason ?? 'already-current';
  return result;
}

function successAction(item: PlanItem): ResultAction {
  switch (item.action) {
    case 'install':
      return 'installed';
    case 'update':
      return 'updated';
    case 'remove':
      return 'removed';
    default:
      return 'skipped';
  }
}

function plannedResult(item: PlanItem): ResultItem {
  const result = baseResult(item);
  result.action = successAction(item);
  result.reason = 'dry-run';
  return result;
}

function failedResult(item: PlanItem, error: ErrorInfo): ResultItem {
  const result = baseResult(item);
  result.action = isConflictCode(error.code) ? 'conflict' : 'failed';
  result.error = error;
  return result;
}

function renameOptions(options: ExecuteOptions): RenameOptions {
  return { retryDelaysMs: options.retryDelaysMs, rename: options.rename };
}

async function copyToTemp(
  item: PlanItem,
  manifest: SkillManifest,
  tempDir: string,
  options: ExecuteOptions,
  emit: (event: ExecEvent) => void,
): Promise<void> {
  const { signal } = options;
  await copySnapshotEntries(manifest.entries, tempDir, {
    beforeEntry: async () => {
      ensureNotAborted(signal);
    },
    onFile: async (rel, index, total) => {
      emit({ type: 'copy', item, rel, index, total });
      await options.hooks?.beforeCopyFile?.(item, rel, index, total);
      ensureNotAborted(signal);
    },
  });
}

async function performInstall(
  item: PlanItem,
  manifest: SkillManifest,
  options: ExecuteOptions,
  emit: (event: ExecEvent) => void,
): Promise<void> {
  const parent = path.dirname(item.targetPath);
  const base = path.basename(item.targetPath);
  const removeImpl = options.removeTreeImpl;
  const renameImpl = renameOptions(options);
  await mkdir(parent, { recursive: true });
  ensureNotAborted(options.signal);
  const tempDir = await mkdtemp(path.join(parent, `.${base}.sk-tmp-`));
  registerTempDir(tempDir);
  let backup: string | null = null;
  let movedOld = false;
  try {
    await chmod(tempDir, 0o755).catch(() => undefined);
    await copyToTemp(item, manifest, tempDir, options, emit);
    ensureNotAborted(options.signal);
    if (item.overwrite && existsSync(item.targetPath)) {
      backup = uniqueSibling(item.targetPath, 'bak');
      await renameWithRetry(item.targetPath, backup, renameImpl);
      registerBackup(item.targetPath, backup);
      movedOld = true;
    }
    ensureNotAborted(options.signal);
    await renameWithRetry(tempDir, item.targetPath, renameImpl);
    unregisterTempDir(tempDir);
    if (backup) {
      unregisterBackup(backup);
      const oldBackup = backup;
      backup = null;
      await cleanupBackup(oldBackup, removeImpl);
    }
  } catch (err) {
    if (movedOld && backup) {
      try {
        if (existsSync(item.targetPath)) await safeRemove(item.targetPath, removeImpl);
        await renameWithRetry(backup, item.targetPath, renameImpl);
        unregisterBackup(backup);
      } catch {
        // Restore failed: keep the backup registered so interrupt cleanup can retry.
      }
    }
    unregisterTempDir(tempDir);
    await safeRemove(tempDir, removeImpl);
    throw err;
  }
}

async function performUpdate(
  item: PlanItem,
  manifest: SkillManifest,
  options: ExecuteOptions,
  emit: (event: ExecEvent) => void,
): Promise<void> {
  const parent = path.dirname(item.targetPath);
  const base = path.basename(item.targetPath);
  const removeImpl = options.removeTreeImpl;
  const renameImpl = renameOptions(options);
  await mkdir(parent, { recursive: true });
  ensureNotAborted(options.signal);
  const tempDir = await mkdtemp(path.join(parent, `.${base}.sk-tmp-`));
  registerTempDir(tempDir);
  let backup: string | null = null;
  let movedOld = false;
  try {
    await chmod(tempDir, 0o755).catch(() => undefined);
    await copyToTemp(item, manifest, tempDir, options, emit);
    ensureNotAborted(options.signal);
    backup = uniqueSibling(item.targetPath, 'bak');
    await renameWithRetry(item.targetPath, backup, renameImpl);
    registerBackup(item.targetPath, backup);
    movedOld = true;
    ensureNotAborted(options.signal);
    await renameWithRetry(tempDir, item.targetPath, renameImpl);
    unregisterTempDir(tempDir);
    unregisterBackup(backup);
    const oldBackup = backup;
    backup = null;
    await cleanupBackup(oldBackup, removeImpl);
  } catch (err) {
    if (movedOld && backup) {
      try {
        if (existsSync(item.targetPath)) await safeRemove(item.targetPath, removeImpl);
        await renameWithRetry(backup, item.targetPath, renameImpl);
        unregisterBackup(backup);
      } catch {
        // Keep backup registered for interrupt cleanup.
      }
    }
    unregisterTempDir(tempDir);
    await safeRemove(tempDir, removeImpl);
    throw err;
  }
}

async function performRemove(item: PlanItem, options: ExecuteOptions): Promise<void> {
  const removeImpl = options.removeTreeImpl ?? removeTree;
  const renameImpl = renameOptions(options);
  const backup = uniqueSibling(item.targetPath, 'bak');
  await renameWithRetry(item.targetPath, backup, renameImpl);
  registerBackup(item.targetPath, backup);
  try {
    await removeImpl(backup);
    unregisterBackup(backup);
  } catch (err) {
    try {
      if (existsSync(item.targetPath)) await safeRemove(item.targetPath, removeImpl);
      await renameWithRetry(backup, item.targetPath, renameImpl);
      unregisterBackup(backup);
    } catch {
      // Keep backup registered for interrupt cleanup.
    }
    throw err;
  }
}

function isActionable(item: PlanItem): boolean {
  return item.action === 'install' || item.action === 'update' || item.action === 'remove';
}

/**
 * Execute a plan built by plan.ts. `--dry-run` runs the same precheck/plan logic but performs
 * no writes. Failures are isolated per item; precheck failures block all writes.
 */
export async function executePlan(plan: Plan, options: ExecuteOptions): Promise<ExecutionReport> {
  const dryRun = options.dryRun ?? false;
  const emit = (event: ExecEvent): void => {
    options.onEvent?.(event);
  };
  const results: Array<ResultItem | undefined> = new Array(plan.items.length);
  const actionable: Array<{ item: PlanItem; index: number }> = [];
  for (const [index, item] of plan.items.entries()) {
    if (isActionable(item)) actionable.push({ item, index });
    else results[index] = nonActionableResult(item);
  }

  if (actionable.length > 0) {
    ensureNotAborted(options.signal);
    const precheck = await precheckPlan(plan, { snapshot: options.snapshot, env: options.env });
    if (!precheck.ok || dryRun) {
      for (const { item, index } of actionable) {
        const failure = precheck.failures.get(item);
        if (failure) results[index] = failedResult(item, failure);
        else if (dryRun) results[index] = plannedResult(item);
        else {
          const skipped = baseResult(item);
          skipped.action = 'skipped';
          skipped.reason = 'preflight-aborted';
          results[index] = skipped;
        }
      }
    } else {
      for (const [position, { item, index }] of actionable.entries()) {
        ensureNotAborted(options.signal);
        let result: ResultItem;
        try {
          await options.hooks?.beforeItem?.(item, position + 1, actionable.length);
          ensureNotAborted(options.signal);
          emit({ type: 'item-start', item, index: position + 1, total: actionable.length });
          const manifest = precheck.manifests.get(item.skill)!;
          if (item.action === 'install') {
            await performInstall(item, manifest, options, emit);
          } else if (item.action === 'update') {
            await performUpdate(item, manifest, options, emit);
          } else {
            await performRemove(item, options);
          }
          result = baseResult(item);
          result.action = successAction(item);
        } catch (err) {
          if (err instanceof InterruptedError || isInterrupted()) {
            throw err instanceof InterruptedError ? err : new InterruptedError();
          }
          const error = errorInfoFromUnknown(err, {
            skill: item.skill,
            path: item.displayPath,
            code: 'E_IO',
          });
          result = failedResult(item, error);
        }
        results[index] = result;
        emit({ type: 'item-finish', item, result });
      }
    }
  }

  const finalResults = results.map((result, index) => {
    if (result) return result;
    // Defensive fallback (should not happen).
    const item = plan.items[index]!;
    return nonActionableResult(item);
  });
  const errors = finalResults.filter((result) => result.error).map((result) => result.error!);
  const exitCode = exitCodeForErrors(errors);
  return {
    command: plan.command,
    ok: exitCode === EXIT.OK,
    dryRun,
    scope: plan.scope,
    results: finalResults,
    errors,
    exitCode,
    plan,
  };
}

/** Remove any registered temp dirs/backups synchronously (used by signal handlers). */
export function cleanupOnInterruptSync(): void {
  cleanupActiveOperationsSync();
}

export interface ResultSummary {
  installed: number;
  updated: number;
  removed: number;
  skipped: number;
  failed: number;
  conflict: number;
}

export function summarizeResults(results: readonly ResultItem[]): ResultSummary {
  const summary: ResultSummary = { installed: 0, updated: 0, removed: 0, skipped: 0, failed: 0, conflict: 0 };
  for (const result of results) {
    if (result.error) {
      if (result.action === 'conflict') summary.conflict++;
      else summary.failed++;
      continue;
    }
    switch (result.action) {
      case 'installed':
        summary.installed++;
        break;
      case 'updated':
        summary.updated++;
        break;
      case 'removed':
        summary.removed++;
        break;
      default:
        summary.skipped++;
        break;
    }
  }
  return summary;
}

export function isDirectoryEntry(target: string): boolean {
  try {
    return lstatSync(target).isDirectory();
  } catch {
    return false;
  }
}

export type { DiffCounts };
