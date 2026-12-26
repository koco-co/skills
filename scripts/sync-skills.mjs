#!/usr/bin/env node
// 从上游仓库同步 Skill 目录，并支持将本地 `skills/` 安装到 `~/.agents/skills/`。
//
// `sources.json` 登记需要自动跟踪的上游 Skill 目录；未登记的本地 Skill
// 直接放在 `skills/<name>/`。
//
// 用法：
//   node scripts/sync-skills.mjs                  # 拉取并同步上游 Skill 到 skills/
//   node scripts/sync-skills.mjs --check          # 仅检查上游 Skill 是否过期（不碰 $HOME）
//   node scripts/sync-skills.mjs --install        # 离线将本地 skills/ 全部复制同步到 ~/.agents/skills/
//   node scripts/sync-skills.mjs --sync --install # 先同步上游，再安装到 ~/.agents/skills/

import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES_FILE = "sources.json";
const SKILLS_DIR = "skills";
const HOME_SKILLS_DIR = join(homedir(), ".agents", "skills");
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF_NAME = /^[A-Za-z0-9._/-]+$/;
const SOURCE_FIELDS = new Set(["repo", "ref", "path"]);
const IGNORED_METADATA = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const args = new Set(process.argv.slice(2));
const check = args.has("--check");
const install = args.has("--install");
const shouldSync = !install || args.has("--sync") || check;
let dirty = false;

function fail(message) {
  throw new Error(message);
}

function assertRelativePath(pathname, label) {
  if (
    typeof pathname !== "string" ||
    !pathname ||
    pathname.startsWith("/") ||
    pathname.includes("\\") ||
    pathname.includes("\0")
  ) {
    fail(`${label} 必须是上游仓库内的相对目录路径：${String(pathname)}`);
  }

  const segments = pathname.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    fail(`${label} 必须是上游仓库内的相对目录路径：${pathname}`);
  }
}

function normalizeMode(mode) {
  return mode & 0o111 ? 0o755 : 0o644;
}

async function fetchBuffer(url) {
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "koco-co/skills-sync" },
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  fail(`拉取 ${url} 失败（已重试 3 次）：${lastError.message}`);
}

function parseTarNumber(buffer, label) {
  const text = buffer
    .toString("ascii")
    .replace(/\0.*$/, "")
    .trim();
  if (!text) {
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) {
    fail(`GitHub 归档的 tar ${label} 字段不合法`);
  }

  const value = Number.parseInt(text, 8);
  if (!Number.isSafeInteger(value)) {
    fail(`GitHub 归档的 tar ${label} 字段过大`);
  }
  return value;
}

function decodeTarString(buffer) {
  const end = buffer.indexOf(0);
  return buffer.toString("utf8", 0, end === -1 ? buffer.length : end);
}

function normalizeArchivePath(pathname) {
  if (
    !pathname ||
    pathname.startsWith("/") ||
    pathname.includes("\\") ||
    pathname.includes("\0")
  ) {
    fail(`GitHub 归档包含不安全的路径：${pathname}`);
  }

  const segments = pathname.split("/");
  if (segments.includes("..")) {
    fail(`GitHub 归档包含不安全的路径：${pathname}`);
  }

  const normalized = segments.filter((segment) => segment && segment !== ".").join("/");
  if (!normalized) {
    fail(`GitHub 归档包含空路径：${pathname}`);
  }
  return normalized;
}

function parsePax(data) {
  const records = {};
  let offset = 0;

  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) {
      fail("GitHub 归档的 PAX 扩展头格式错误");
    }

    const length = Number.parseInt(
      data.toString("ascii", offset, space),
      10,
    );
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      offset + length > data.length ||
      data[offset + length - 1] !== 0x0a
    ) {
      fail("GitHub 归档的 PAX 扩展头长度非法");
    }

    const recordEnd = offset + length - 1;
    const equals = data.indexOf(0x3d, space + 1);
    if (equals === -1 || equals >= recordEnd) {
      fail("GitHub 归档的 PAX 扩展头记录非法");
    }

    const key = data.toString("utf8", space + 1, equals);
    records[key] = data.toString("utf8", equals + 1, recordEnd);
    offset += length;
  }

  return records;
}

function parseArchive(buffer) {
  let archive;
  try {
    archive = gunzipSync(buffer);
  } catch (error) {
    fail(`解压 GitHub 归档失败：${error.message}`);
  }

  const entries = new Map();
  const roots = new Set();
  let offset = 0;
  let pax = {};
  let longName;

  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) {
      break;
    }

    let checksum = 0;
    for (let index = 0; index < 512; index += 1) {
      checksum +=
        index >= 148 && index < 156 ? 0x20 : header[index];
    }
    if (parseTarNumber(header.subarray(148, 156), "checksum") !== checksum) {
      fail("GitHub 归档的 tar 头校验失败");
    }

    const size = parseTarNumber(header.subarray(124, 136), "size");
    const type = String.fromCharCode(header[156]);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;
    if (dataEnd > archive.length || nextOffset > archive.length) {
      fail("GitHub 归档数据不完整");
    }
    const data = archive.subarray(dataStart, dataEnd);

    if (type === "x") {
      pax = { ...pax, ...parsePax(data) };
      offset = nextOffset;
      continue;
    }
    if (type === "g") {
      offset = nextOffset;
      continue;
    }
    if (type === "L") {
      longName = decodeTarString(data);
      offset = nextOffset;
      continue;
    }

    const headerPrefix = decodeTarString(header.subarray(345, 500));
    const headerName = decodeTarString(header.subarray(0, 100));
    const rawName =
      pax.path ??
      longName ??
      (headerPrefix ? `${headerPrefix}/${headerName}` : headerName);
    pax = {};
    longName = undefined;

    const pathname = normalizeArchivePath(rawName);
    roots.add(pathname.split("/")[0]);
    const mode = normalizeMode(
      parseTarNumber(header.subarray(100, 108), "mode") & 0o777,
    );

    if (type === "0" || type === "\0" || type === "7") {
      entries.set(pathname, { type: "file", data, mode });
    } else if (type === "5") {
      entries.set(pathname, { type: "directory" });
    } else {
      entries.set(pathname, { type: "unsupported" });
    }

    offset = nextOffset;
  }

  if (roots.size !== 1) {
    fail(
      `无法识别 GitHub 归档根目录（候选：${[...roots].join(", ") || "无"}）`,
    );
  }

  return { root: [...roots][0], entries };
}

async function loadArchive(repo, ref) {
  const url = `https://codeload.github.com/${repo}/tar.gz/${ref}`;
  const buffer = await fetchBuffer(url);
  try {
    return parseArchive(buffer);
  } catch (error) {
    fail(`${repo}@${ref}：${error.message}`);
  }
}

function rewriteSkillName(text, name) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/);
  if (!match) {
    fail("SKILL.md 缺少 YAML frontmatter");
  }

  const firstNewline = text.indexOf("\n") + 1;
  const frontmatterEnd = match[0].length - 3;
  const frontmatter = text.slice(firstNewline, frontmatterEnd);
  if (!/^description\s*:/m.test(frontmatter)) {
    fail("SKILL.md frontmatter 缺少 description");
  }

  const lines = frontmatter.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let found = false;
  const updated = lines
    .map((line) => {
      const ending = line.endsWith("\r\n")
        ? "\r\n"
        : line.endsWith("\n")
          ? "\n"
          : "";
      const content = line.slice(0, line.length - ending.length);
      if (!/^name\s*:/.test(content)) {
        return line;
      }
      if (found) {
        fail("SKILL.md frontmatter 包含多个 name 字段");
      }
      found = true;
      return `name: ${name}${ending}`;
    })
    .join("");

  if (!found) {
    fail("SKILL.md frontmatter 缺少 name");
  }

  return (
    text.slice(0, firstNewline) +
    updated +
    text.slice(frontmatterEnd)
  );
}

function extractSkillDirectory(archive, pathname, name) {
  const sourceRoot = `${archive.root}/${pathname}`;
  const prefix = `${sourceRoot}/`;
  const files = new Map();

  for (const [entryPath, entry] of archive.entries) {
    if (!entryPath.startsWith(prefix)) {
      continue;
    }
    const relative = entryPath.slice(prefix.length);
    if (
      relative
        .split("/")
        .some(
          (segment) =>
            IGNORED_METADATA.has(segment) || segment === "__MACOSX",
        )
    ) {
      continue;
    }
    if (entry.type === "directory") {
      continue;
    }
    if (entry.type !== "file") {
      fail(`${name} 的上游目录包含不支持的文件类型：${relative}`);
    }
    files.set(relative, entry);
  }

  if (!files.has("SKILL.md")) {
    fail(`${name} 的上游目录缺少 SKILL.md：${pathname}`);
  }

  const skillFile = files.get("SKILL.md");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text;
  try {
    text = decoder.decode(skillFile.data);
  } catch {
    fail(`${name} 的 SKILL.md 不是合法的 UTF-8`);
  }
  files.set("SKILL.md", {
    ...skillFile,
    data: Buffer.from(rewriteSkillName(text, name), "utf8"),
  });

  return files;
}

async function loadSources() {
  const text = await readFile(join(ROOT, SOURCES_FILE), "utf8");
  let sources;
  try {
    sources = JSON.parse(text);
  } catch (error) {
    fail(`${SOURCES_FILE} 不是合法的 JSON：${error.message}`);
  }

  if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
    fail(`${SOURCES_FILE} 必须是一个以 skill 名称为键的对象`);
  }

  for (const [name, entry] of Object.entries(sources)) {
    if (!SKILL_NAME.test(name)) {
      fail(`skill 名称不合法：${name}`);
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      fail(`${name} 的配置必须是对象`);
    }

    const extraFields = Object.keys(entry).filter(
      (key) => !SOURCE_FIELDS.has(key),
    );
    if (extraFields.length) {
      fail(
        `${name} 包含不支持的字段：${extraFields.join(", ")}；上游 Skill 仅支持 ${[...SOURCE_FIELDS].join(", ")}`,
      );
    }
    if (!REPO_NAME.test(entry.repo ?? "")) {
      fail(`${name}.repo 必须是 "owner/repo" 形式`);
    }
    if (
      !REF_NAME.test(entry.ref ?? "") ||
      entry.ref.includes("..") ||
      entry.ref.startsWith("/")
    ) {
      fail(`${name}.ref 必须是合法的 Git ref`);
    }
    assertRelativePath(entry.path, `${name}.path`);
  }

  return sources;
}

async function readTree(root) {
  const files = new Map();

  async function walk(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (
        IGNORED_METADATA.has(entry.name) ||
        (entry.isDirectory() && entry.name === "__MACOSX")
      ) {
        continue;
      }
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, relative);
      } else if (entry.isFile()) {
        files.set(relative, (await stat(absolute)).mode & 0o777);
      } else {
        fail(`Skill 目录中存在不支持的文件类型：${absolute}`);
      }
    }
  }

  await walk(root);
  return files;
}

async function treesEqual(left, right) {
  let leftFiles;
  let rightFiles;

  try {
    [leftFiles, rightFiles] = await Promise.all([
      readTree(left),
      readTree(right),
    ]);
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

async function treeMatches(root, expected) {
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

async function writeTree(root, expected) {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  const entries = [...expected].sort(([left], [right]) =>
    left.localeCompare(right),
  );
  for (const [file, entry] of entries) {
    const destination = join(root, ...file.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, entry.data);
    await chmod(destination, entry.mode);
  }
}

async function copyTree(source, destination, tree) {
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

async function syncSources() {
  const sources = await loadSources();
  const archiveCache = new Map();

  for (const [name, entry] of Object.entries(sources)) {
    const key = `${entry.repo}@${entry.ref}`;
    if (!archiveCache.has(key)) {
      archiveCache.set(key, loadArchive(entry.repo, entry.ref));
    }
    const archive = await archiveCache.get(key);
    const files = extractSkillDirectory(archive, entry.path, name);
    const relativePath = `${SKILLS_DIR}/${name}`;
    const destination = join(ROOT, relativePath);

    if (await treeMatches(destination, files)) {
      console.log(`已是最新：${relativePath}`);
      continue;
    }

    dirty = true;
    if (check) {
      console.log(`需要更新：${relativePath}`);
      continue;
    }

    await writeTree(destination, files);
    console.log(`已写入：${relativePath}（${files.size} 个文件）`);
  }
}

async function installSkillsToHome() {
  const sourceRoot = join(ROOT, SKILLS_DIR);
  const targetRoot = HOME_SKILLS_DIR;
  const entries = await readdir(sourceRoot, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  if (!check) {
    await mkdir(targetRoot, { recursive: true });
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }

    const source = join(sourceRoot, entry.name);
    let tree;
    try {
      tree = await readTree(source);
    } catch (error) {
      fail(`读取 ${SKILLS_DIR}/${entry.name} 失败：${error.message}`);
    }
    if (!tree.has("SKILL.md")) {
      continue;
    }

    const destination = join(targetRoot, entry.name);
    if (await treesEqual(source, destination)) {
      console.log(`已是最新：${destination}`);
      continue;
    }

    dirty = true;
    if (check) {
      console.log(`需要更新：${destination}`);
      continue;
    }

    await copyTree(source, destination, tree);
    console.log(`已安装：${destination}（${tree.size} 个文件）`);
  }
}

if (shouldSync) {
  await syncSources();
}
if (install) {
  await installSkillsToHome();
}

if (check && dirty) {
  console.error(
    install
      ? "\n上游 Skill 或 ~/.agents/skills/ 已过期，请运行：node scripts/sync-skills.mjs --sync --install"
      : "\n生成文件已过期，请运行：node scripts/sync-skills.mjs",
  );
  process.exit(1);
}
