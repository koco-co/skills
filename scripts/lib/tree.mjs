// Skill 目录树的读取、比较与镜像写入。
// 忽略系统元数据；遇到符号链接等不支持的文件类型直接失败。

import { chmod, copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { IGNORED_METADATA } from "./sources.mjs";

export function normalizeMode(mode) {
  return mode & 0o111 ? 0o755 : 0o644;
}

function isIgnoredEntry(name, isDirectory) {
  return IGNORED_METADATA.has(name) || (isDirectory && name === "__MACOSX");
}

export async function readTree(root) {
  const files = new Map();

  async function walk(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    );

    for (const entry of entries) {
      if (isIgnoredEntry(entry.name, entry.isDirectory())) {
        continue;
      }
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, relative);
      } else if (entry.isFile()) {
        files.set(relative, normalizeMode((await stat(absolute)).mode & 0o777));
      } else {
        throw new Error(`Skill 目录中存在不支持的文件类型：${absolute}`);
      }
    }
  }

  await walk(root);
  return files;
}

export async function treesEqual(left, right) {
  let leftFiles;
  let rightFiles;

  try {
    [leftFiles, rightFiles] = await Promise.all([readTree(left), readTree(right)]);
  } catch {
    // 任一目录不存在或不可读时视为不一致，由后续镜像流程重建。
    return false;
  }

  if (leftFiles.size !== rightFiles.size) {
    return false;
  }
  for (const [file, mode] of leftFiles) {
    if (rightFiles.get(file) !== mode) {
      return false;
    }
    const [leftContent, rightContent] = await Promise.all([
      readFile(join(left, ...file.split("/"))),
      readFile(join(right, ...file.split("/"))),
    ]);
    if (!leftContent.equals(rightContent)) {
      return false;
    }
  }

  return true;
}

export async function treeMatches(root, expected) {
  let actual;
  try {
    actual = await readTree(root);
  } catch {
    // 目标目录尚未生成时视为未匹配，由后续同步流程写入。
    return false;
  }

  if (actual.size !== expected.size) {
    return false;
  }
  for (const [file, entry] of expected) {
    if (actual.get(file) !== entry.mode) {
      return false;
    }
    const content = await readFile(join(root, ...file.split("/")));
    if (!content.equals(entry.data)) {
      return false;
    }
  }
  return true;
}

export async function writeTree(root, expected) {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  const entries = [...expected].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  for (const [file, entry] of entries) {
    const destination = join(root, ...file.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, entry.data);
    await chmod(destination, entry.mode);
  }
}

export async function copyTree(source, destination, tree) {
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  for (const [file, mode] of tree) {
    const from = join(source, ...file.split("/"));
    const to = join(destination, ...file.split("/"));
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
    await chmod(to, mode);
  }
}
