import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readdir, readFile, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import type { DiffCounts, SnapshotEntry } from './types.js';

/** File/directory names treated as OS/tooling metadata and ignored in comparisons. */
export const IGNORED_METADATA_NAMES: ReadonlySet<string> = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '__MACOSX',
  '__pycache__',
]);

const IGNORED_METADATA_SUFFIXES = ['.pyc', '.pyo'];

export function isIgnoredMetadata(name: string): boolean {
  if (IGNORED_METADATA_NAMES.has(name)) return true;
  const lower = name.toLowerCase();
  return IGNORED_METADATA_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

export type WalkEntryType = 'file' | 'dir' | 'symlink' | 'other';

export interface WalkEntry {
  rel: string;
  abs: string;
  type: WalkEntryType;
  exec: boolean;
  size: number;
}

export interface WalkOptions {
  /** Compare executable bits (disabled on Windows). */
  checkExec?: boolean;
}

function defaultCheckExec(): boolean {
  return process.platform !== 'win32';
}

function toWalkEntry(
  root: string,
  rel: string,
  abs: string,
  type: WalkEntryType,
  mode: number,
  size: number,
  checkExec: boolean,
): WalkEntry {
  return { rel, abs, type, exec: type === 'file' && checkExec ? (mode & 0o111) !== 0 : false, size };
}

/**
 * Recursively walk a directory without following symlinks, ignoring OS/tool metadata.
 * Missing root returns an empty list. Entries are sorted by relative path.
 */
export function walkTreeSync(root: string, options: WalkOptions = {}): WalkEntry[] {
  const checkExec = options.checkExec ?? defaultCheckExec();
  const out: WalkEntry[] = [];

  const visit = (absDir: string, relDir: string): void => {
    let names: string[];
    try {
      names = readdirSync(absDir).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) {
      if (isIgnoredMetadata(name)) continue;
      const abs = path.join(absDir, name);
      const rel = relDir === '' ? name : `${relDir}/${name}`;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) {
        out.push(toWalkEntry(root, rel, abs, 'symlink', st.mode, 0, checkExec));
      } else if (st.isDirectory()) {
        out.push(toWalkEntry(root, rel, abs, 'dir', st.mode, 0, checkExec));
        visit(abs, rel);
      } else if (st.isFile()) {
        out.push(toWalkEntry(root, rel, abs, 'file', st.mode, st.size, checkExec));
      } else {
        out.push(toWalkEntry(root, rel, abs, 'other', st.mode, 0, checkExec));
      }
    }
  };

  const rootStat = lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw Object.assign(new Error(`Not a directory: ${root}`), { code: 'ENOTDIR' });
  }
  visit(root, '');
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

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
  const checkExec = options.checkExec ?? defaultCheckExec();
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
    const exec = checkExec ? entry.exec : entry.exec;
    await chmod(target, exec ? 0o755 : 0o644);
    await options.onFile?.(entry.rel, index, files.length);
  }
}

/** Remove a file, symlink or directory tree without following symlinks. Missing paths are ignored. */
export function removeTreeSync(target: string): void {
  let st;
  try {
    st = lstatSync(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  if (st.isDirectory()) {
    let names: string[];
    try {
      names = readdirSync(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) removeTreeSync(path.join(target, name));
    rmdirSync(target);
  } else {
    unlinkSync(target);
  }
}

/** Best-effort sync cleanup used by interrupt handlers; never throws. */
export function safeRemoveTreeSync(target: string): void {
  try {
    removeTreeSync(target);
  } catch {
    // Ignore cleanup failures during interrupt handling.
  }
}

/** Async recursive remove without following symlinks. Missing paths are ignored. */
export async function removeTree(target: string): Promise<void> {
  let st;
  try {
    st = await lstat(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  if (st.isDirectory()) {
    let names: string[];
    try {
      names = await readdir(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) await removeTree(path.join(target, name));
    await rmdir(target);
  } else {
    await unlink(target);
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
