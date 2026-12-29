/**
 * Shared filesystem tree utilities for both the CLI and repository scripts.
 *
 * Ignores OS/tooling metadata and never follows symlinks when walking or
 * deleting directory trees.
 */

import { lstatSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { chmod, lstat, mkdir, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** File/directory names treated as OS/tooling metadata and ignored in comparisons. */
export const IGNORED_METADATA_NAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '__MACOSX',
  '__pycache__',
]);

const IGNORED_METADATA_SUFFIXES = ['.pyc', '.pyo'];

/**
 * @param {string} name
 * @returns {boolean}
 */
export function isIgnoredMetadata(name) {
  if (IGNORED_METADATA_NAMES.has(name)) return true;
  const lower = name.toLowerCase();
  return IGNORED_METADATA_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * Normalize POSIX file permission bits to executable (0755) or regular (0644).
 * @param {number} mode
 * @returns {number}
 */
export function normalizeMode(mode) {
  return mode & 0o111 ? 0o755 : 0o644;
}

export function defaultCheckExec() {
  return process.platform !== 'win32';
}

/** @typedef {'file' | 'dir' | 'symlink' | 'other'} WalkEntryType */
/** @typedef {{ rel: string, abs: string, type: WalkEntryType, exec: boolean, size: number }} WalkEntry */
/** @typedef {{ checkExec?: boolean }} WalkOptions */

/**
 * @param {string} rel
 * @param {string} abs
 * @param {WalkEntryType} type
 * @param {number} mode
 * @param {number} size
 * @param {boolean} checkExec
 * @returns {WalkEntry}
 */
function toWalkEntry(rel, abs, type, mode, size, checkExec) {
  return {
    rel,
    abs,
    type,
    exec: type === 'file' && checkExec ? (mode & 0o111) !== 0 : false,
    size,
  };
}

/**
 * Recursively walk a directory without following symlinks, ignoring OS/tool metadata.
 * Entries are sorted by relative path.
 * @param {string} root
 * @param {WalkOptions} [options]
 * @returns {WalkEntry[]}
 */
export function walkTreeSync(root, options = {}) {
  const checkExec = options.checkExec ?? defaultCheckExec();
  /** @type {WalkEntry[]} */
  const out = [];

  /**
   * @param {string} absDir
   * @param {string} relDir
   */
  const visit = (absDir, relDir) => {
    /** @type {string[]} */
    let names;
    try {
      names = readdirSync(absDir).sort();
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) {
      if (isIgnoredMetadata(name)) continue;
      const abs = path.join(absDir, name);
      const rel = relDir === '' ? name : `${relDir}/${name}`;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) {
        out.push(toWalkEntry(rel, abs, 'symlink', st.mode, 0, checkExec));
      } else if (st.isDirectory()) {
        out.push(toWalkEntry(rel, abs, 'dir', st.mode, 0, checkExec));
        visit(abs, rel);
      } else if (st.isFile()) {
        out.push(toWalkEntry(rel, abs, 'file', st.mode, st.size, checkExec));
      } else {
        out.push(toWalkEntry(rel, abs, 'other', st.mode, 0, checkExec));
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

/**
 * Read a skill directory tree into a Map of relative paths to normalized POSIX modes.
 * Rejects symlinks and other unsupported file types.
 * @param {string} root
 * @param {WalkOptions} [options]
 * @returns {Promise<Map<string, number>>}
 */
export async function readTree(root, options = {}) {
  const entries = walkTreeSync(root, options);
  /** @type {Map<string, number>} */
  const files = new Map();

  for (const entry of entries) {
    if (entry.type === 'dir') continue;
    if (entry.type === 'file') {
      files.set(entry.rel, entry.exec ? 0o755 : 0o644);
    } else {
      throw new Error(`Unsupported entry in skill directory: ${entry.abs}`);
    }
  }

  return files;
}

/**
 * Check whether an on-disk directory matches an in-memory map of `{ data: Buffer, mode: number }`.
 * @param {string} root
 * @param {Map<string, { data: Buffer, mode: number }>} expected
 * @returns {Promise<boolean>}
 */
export async function treeMatches(root, expected) {
  /** @type {Map<string, number>} */
  let actual;
  try {
    actual = await readTree(root);
  } catch {
    return false;
  }

  if (actual.size !== expected.size) {
    return false;
  }
  for (const [file, entry] of expected) {
    const expectedMode = defaultCheckExec() ? normalizeMode(entry.mode) : 0o644;
    if (actual.get(file) !== expectedMode) {
      return false;
    }
    const content = await readFile(path.join(root, ...file.split('/')));
    if (!content.equals(entry.data)) {
      return false;
    }
  }
  return true;
}

/**
 * Cleanly rewrite a directory with an in-memory map of `{ data: Buffer, mode: number }`.
 * @param {string} root
 * @param {Map<string, { data: Buffer, mode: number }>} expected
 * @returns {Promise<void>}
 */
export async function writeTree(root, expected) {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  const entries = [...expected].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  for (const [file, entry] of entries) {
    const destination = path.join(root, ...file.split('/'));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, entry.data);
    await chmod(destination, entry.mode);
  }
}

/**
 * Remove a file, symlink or directory tree without following symlinks.
 * Missing paths are ignored.
 * @param {string} target
 * @returns {void}
 */
export function removeTreeSync(target) {
  let st;
  try {
    st = lstatSync(target);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
    throw err;
  }
  if (st.isDirectory()) {
    /** @type {string[]} */
    let names;
    try {
      names = readdirSync(target);
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) removeTreeSync(path.join(target, name));
    rmdirSync(target);
  } else {
    unlinkSync(target);
  }
}

/**
 * Best-effort sync cleanup used by interrupt handlers; never throws.
 * @param {string} target
 * @returns {void}
 */
export function safeRemoveTreeSync(target) {
  try {
    removeTreeSync(target);
  } catch {
    // Ignore cleanup failures during interrupt handling.
  }
}

/**
 * Async recursive remove without following symlinks. Missing paths are ignored.
 * @param {string} target
 * @returns {Promise<void>}
 */
export async function removeTree(target) {
  let st;
  try {
    st = await lstat(target);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
    throw err;
  }
  if (st.isDirectory()) {
    /** @type {string[]} */
    let names;
    try {
      names = await readdir(target);
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') return;
      throw err;
    }
    for (const name of names) await removeTree(path.join(target, name));
    await rmdir(target);
  } else {
    await unlink(target);
  }
}
