import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  statSync,
} from 'node:fs';
import { chmod, copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  IGNORED_METADATA_NAMES,
  defaultCheckExec,
  isIgnoredMetadata,
  normalizeMode,
  removeTree,
  removeTreeSync,
  safeRemoveTreeSync,
  walkTreeSync,
  type WalkEntry,
  type WalkEntryType,
  type WalkOptions,
} from './shared/tree.js';
import type { DiffCounts, SnapshotEntry } from './types.js';

export {
  IGNORED_METADATA_NAMES,
  isIgnoredMetadata,
  normalizeMode,
  removeTree,
  removeTreeSync,
  safeRemoveTreeSync,
  walkTreeSync,
};
export type { WalkEntry, WalkEntryType, WalkOptions };

export function snapshotEntriesFromWalk(entries: WalkEntry[]): SnapshotEntry[] {
  return entries.map((entry) => ({
    rel: entry.rel,
    type: entry.type === 'dir' ? 'dir' : 'file',
    abs: entry.abs,
    exec: entry.exec,
    size: entry.size,
  }));
}

export interface CompareResult {
  same: boolean;
  counts: DiffCounts;
}

function filesEqual(source: SnapshotEntry, targetAbs: string): boolean {
  try {
    const targetStat = statSync(targetAbs);
    if (!targetStat.isFile()) return false;
    if (targetStat.size !== source.size) return false;
    const a = readFileSync(source.abs);
    const b = readFileSync(targetAbs);
    return a.equals(b);
  } catch {
    return false;
  }
}

/**
 * Compare a source tree (snapshot skill) with a target directory.
 * Executable bits and file contents are compared; system metadata is ignored.
 * Extra/missing files are reported as added/modified/removed.
 */
export function compareTrees(
  sourceEntries: readonly SnapshotEntry[],
  targetRoot: string,
  options: WalkOptions = {},
): CompareResult {
  const checkExec = options.checkExec ?? defaultCheckExec();
  const targetEntries = walkTreeSync(targetRoot, { checkExec });
  const source = new Map<string, SnapshotEntry>();
  for (const entry of sourceEntries) source.set(entry.rel, entry);
  const target = new Map<string, WalkEntry>();
  for (const entry of targetEntries) target.set(entry.rel, entry);

  let same = true;
  const counts: DiffCounts = { added: 0, modified: 0, removed: 0 };

  for (const [rel, src] of source) {
    const dst = target.get(rel);
    if (src.type === 'dir') {
      if (!dst || dst.type !== 'dir') same = false;
      continue;
    }
    if (!dst) {
      counts.added++;
      same = false;
      continue;
    }
    if (dst.type !== 'file') {
      counts.modified++;
      same = false;
      continue;
    }
    let equal = true;
    if (dst.size !== src.size) equal = false;
    if (equal && !filesEqual(src, dst.abs)) equal = false;
    if (equal && checkExec && dst.exec !== src.exec) equal = false;
    if (!equal) {
      counts.modified++;
      same = false;
    }
  }

  for (const [rel, dst] of target) {
    if (source.has(rel)) continue;
    if (dst.type === 'dir') {
      // Extra directory: structural difference even when empty.
      same = false;
      continue;
    }
    counts.removed++;
    same = false;
  }

  return { same, counts };
}

export interface CopyTreeOptions {
  checkExec?: boolean;
  onFile?: (rel: string, index: number, total: number) => void | Promise<void>;
  onDir?: (rel: string) => void | Promise<void>;
  beforeEntry?: (rel: string) => void | Promise<void>;
  chmodDirs?: boolean;
}

/**
 * Copy every entry from `sourceEntries` into `destRoot` (which must exist or be created).
 * Files get normalized modes: 0755 for executables, 0644 otherwise.
 */
export async function copySnapshotEntries(
  sourceEntries: readonly SnapshotEntry[],
  destRoot: string,
  options: CopyTreeOptions = {},
): Promise<void> {
  await mkdir(destRoot, { recursive: true });
  const files: SnapshotEntry[] = [];
  for (const entry of sourceEntries) {
    if (entry.type === 'dir') {
      const target = path.join(destRoot, ...entry.rel.split('/'));
      await mkdir(target, { recursive: true });
      if (options.chmodDirs !== false) await chmod(target, 0o755);
      await options.onDir?.(entry.rel);
    } else {
      files.push(entry);
    }
  }
  let index = 0;
  for (const entry of files) {
    index++;
    await options.beforeEntry?.(entry.rel);
    const target = path.join(destRoot, ...entry.rel.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(entry.abs, target);
    await chmod(target, entry.exec ? 0o755 : 0o644);
    await options.onFile?.(entry.rel, index, files.length);
  }
}

export function readFileOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export async function readFileTextOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export function symlinkTargetOf(target: string): string | null {
  try {
    return readlinkSync(target);
  } catch {
    return null;
  }
}

export { chmodSync, mkdirSync };
