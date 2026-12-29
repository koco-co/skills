#!/usr/bin/env node
// 同步上游 Skill、生成 CLI 快照，或将本地 skills/ 展平安装到 ~/.agents/skills/。
//
// 目录结构：skills/<group>/<skill>/。
// `sources.json` 中带 `group` 的条目是单 skill，落地 skills/<group>/<key>/；
// 不带 `group` 的条目是整包，落地 skills/<key>/<skill>/。
//
// 用法：
//   node scripts/sync-skills.mjs                  # 拉取并同步上游 Skill 到 skills/
//   node scripts/sync-skills.mjs --check          # 仅检查上游是否过期（不写盘、不碰 $HOME）
//   node scripts/sync-skills.mjs --assets         # 由 Git 跟踪的 skills/ 生成 cli/assets/ 快照
//   node scripts/sync-skills.mjs --assets --check # 校验快照与 skills/ 一致（不写盘）
//   node scripts/sync-skills.mjs --install        # 离线展平复制到 ~/.agents/skills/（拒绝覆盖有差异的同名 Skill）
//   node scripts/sync-skills.mjs --install --force # 覆盖同名差异目录，原目录先移入 ~/.agents/skill-backups/
//   node scripts/sync-skills.mjs --sync --install # 先同步上游，再安装到 ~/.agents/skills/

import {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { checkAssets, writeAssets } from "./lib/assets.mjs";
import { rewriteSkillName } from "./lib/frontmatter.mjs";
import {
  IGNORED_METADATA,
  IGNORED_METADATA_DIRS,
  isSkillName,
  loadSources,
} from "./lib/sources.mjs";
import { scanLocalSkills } from "./lib/structure.mjs";
import { copyTree, readTree, treeMatches, treesEqual, writeTree } from "./lib/tree.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS_DIR = "skills";

const USAGE = `用法：
  node scripts/sync-skills.mjs                  拉取上游并写入 skills/
  node scripts/sync-skills.mjs --check          只检查上游是否过期，不写盘、不碰 $HOME
  node scripts/sync-skills.mjs --assets         生成 cli/assets/ 快照
  node scripts/sync-skills.mjs --assets --check 校验快照与 skills/ 一致
  node scripts/sync-skills.mjs --install        展平复制到 ~/.agents/skills/
  node scripts/sync-skills.mjs --install --force 覆盖同名差异目录并保留备份
  node scripts/sync-skills.mjs --sync --install 先同步上游，再安装
  node scripts/sync-skills.mjs --sync --install --force 同步后覆盖并备份`;

class UsageError extends Error {}

function fail(message) {
  throw new Error(message);
}

function parseMode(argv) {
  const flags = [...new Set(argv)];

  if (flags.includes("--help") || flags.includes("-h")) {
    if (flags.length !== 1) {
      throw new UsageError("--help 不能与其他参数同时使用");
    }
    return { mode: "help", force: false };
  }
  if (flags.some((flag) => !flag.startsWith("--"))) {
    throw new UsageError(`不支持的参数：${argv.join(" ")}`);
  }

  const force = flags.includes("--force");
  if (force && !flags.includes("--install")) {
    throw new UsageError("--force 仅能与 --install 或 --sync --install 一起使用");
  }
  const baseFlags = flags.filter((flag) => flag !== "--force");
  const has = (flag) => baseFlags.includes(flag);
  const count = baseFlags.length;

  if (count === 0 || (count === 1 && has("--sync"))) {
    return { mode: "sync", force: false };
  }
  if (count === 1 && has("--check")) {
    return { mode: "check", force: false };
  }
  if (count === 1 && has("--install")) {
    return { mode: "install", force };
  }
  if (count === 2 && has("--sync") && has("--install")) {
    return { mode: "sync-install", force };
  }
  if (count === 1 && has("--assets")) {
    return { mode: "assets", force: false };
  }
  if (count === 2 && has("--assets") && has("--check")) {
    return { mode: "assets-check", force: false };
  }

  throw new UsageError(`不支持的参数组合：${argv.join(" ")}`);
}

// ---------------------------------------------------------------------------
// GitHub 归档下载与解析
// ---------------------------------------------------------------------------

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

    const length = Number.parseInt(data.toString("ascii", offset, space), 10);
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
      checksum += index >= 148 && index < 156 ? 0x20 : header[index];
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
    const mode = (parseTarNumber(header.subarray(100, 108), "mode") & 0o777) & 0o111 ? 0o755 : 0o644;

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
    fail(`无法识别 GitHub 归档根目录（候选：${[...roots].join(", ") || "无"}）`);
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

// ---------------------------------------------------------------------------
// 上游目录提取
// ---------------------------------------------------------------------------

function isIgnoredArchiveSegment(segment) {
  return IGNORED_METADATA.has(segment) || IGNORED_METADATA_DIRS.has(segment);
}

/**
 * 列出整包目录下带 SKILL.md 的一级子目录（按名称排序）。
 */
function listBundleSkillNames(archive, pathname, key) {
  const prefix = `${archive.root}/${pathname}/`;
  const candidates = new Set();

  for (const [entryPath, entry] of archive.entries) {
    if (!entryPath.startsWith(prefix)) {
      continue;
    }
    const relative = entryPath.slice(prefix.length);
    const segments = relative.split("/");
    const first = segments[0];
    if (!first || isIgnoredArchiveSegment(first)) {
      continue;
    }
    if (segments.length === 1) {
      if (entry.type === "unsupported") {
        fail(`整包 ${key} 的 ${pathname} 下包含不支持的文件类型：${relative}`);
      }
      if (entry.type === "directory") {
        candidates.add(first);
      }
      continue;
    }
    candidates.add(first);
  }

  const names = [];
  for (const name of [...candidates].sort()) {
    const skillEntry = archive.entries.get(`${prefix}${name}/SKILL.md`);
    if (!skillEntry) {
      continue;
    }
    if (skillEntry.type === "unsupported") {
      fail(`整包 ${key} 的 ${name} 中包含不支持的文件类型：SKILL.md`);
    }
    if (skillEntry.type === "file") {
      if (!isSkillName(name)) {
        fail(
          `整包 ${key} 中的 skill 名不合法：${name}（路径 ${pathname}/${name}）`,
        );
      }
      names.push(name);
    }
  }

  if (names.length === 0) {
    fail(
      `整包 ${key} 的上游目录 ${pathname} 下未找到任何含 SKILL.md 的一级子目录，是否漏写 group？`,
    );
  }

  return names;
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
    if (relative.split("/").some(isIgnoredArchiveSegment)) {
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

  let rewritten;
  try {
    rewritten = rewriteSkillName(text, name);
  } catch (error) {
    fail(`${name}：${error.message}`);
  }

  files.set("SKILL.md", {
    ...skillFile,
    data: Buffer.from(rewritten, "utf8"),
  });

  return files;
}

// ---------------------------------------------------------------------------
// 同步核心
// ---------------------------------------------------------------------------

function sourceLabel(entry, childName) {
  return `${entry.repo}@${entry.ref}:${entry.path}${childName ? `/${childName}` : ""}`;
}

async function planSync(sources) {
  const archives = new Map();

  for (const entry of sources) {
    const cacheKey = `${entry.repo}@${entry.ref}`;
    if (!archives.has(cacheKey)) {
      archives.set(cacheKey, await loadArchive(entry.repo, entry.ref));
    }
  }

  const planned = [];
  const bundleExpected = new Map();

  for (const entry of sources) {
    const archive = archives.get(`${entry.repo}@${entry.ref}`);

    if (entry.kind === "single") {
      const files = extractSkillDirectory(archive, entry.path, entry.key);
      planned.push({
        skillName: entry.key,
        group: entry.group,
        target: entry.target,
        files,
        sourceLabel: sourceLabel(entry),
      });
      continue;
    }

    const children = listBundleSkillNames(archive, entry.path, entry.key);
    bundleExpected.set(entry.key, new Set(children));
    for (const child of children) {
      const childPath = `${entry.path}/${child}`;
      const files = extractSkillDirectory(archive, childPath, child);
      planned.push({
        skillName: child,
        group: entry.key,
        target: `skills/${entry.key}/${child}`,
        files,
        sourceLabel: sourceLabel(entry, child),
      });
    }
  }

  planned.sort((left, right) =>
    left.target < right.target ? -1 : left.target > right.target ? 1 : 0,
  );

  const plannedByName = new Map();
  const plannedByTarget = new Map();
  for (const plan of planned) {
    if (plannedByTarget.has(plan.target)) {
      fail(`落地路径重复：${plan.target}`);
    }
    plannedByTarget.set(plan.target, plan);
    if (plannedByName.has(plan.skillName)) {
      const other = plannedByName.get(plan.skillName);
      fail(
        `Skill 名重复：${plan.skillName} 同时来自 ${other.sourceLabel}（${other.target}）与 ${plan.sourceLabel}（${plan.target}）`,
      );
    }
    plannedByName.set(plan.skillName, plan);
  }

  const local = await scanLocalSkills(ROOT);
  if (local.errors.length) {
    fail(`本地 skills/ 结构校验失败：\n${local.errors.map((error) => `- ${error}`).join("\n")}`);
  }

  for (const localSkill of local.skills) {
    if (plannedByTarget.has(localSkill.relPath)) {
      // 该目录由 sources.json 管理，会被干净重建。
      continue;
    }
    if (bundleExpected.has(localSkill.group)) {
      // 整包 group 目录整体由同步器管理；上游已移除的会被清理。
      continue;
    }
    const conflict = plannedByName.get(localSkill.name);
    if (conflict) {
      fail(
        `Skill 名重复：${localSkill.name} 同时存在于本地 ${localSkill.relPath} 与上游 ${conflict.target}（来源 ${conflict.sourceLabel}）`,
      );
    }
  }

  const localByPath = new Map(local.skills.map((skill) => [skill.relPath, skill]));
  const statuses = [];
  for (const plan of planned) {
    if (!localByPath.has(plan.target)) {
      statuses.push({ plan, status: "added" });
    } else if (await treeMatches(join(ROOT, plan.target), plan.files)) {
      statuses.push({ plan, status: "unchanged" });
    } else {
      statuses.push({ plan, status: "updated" });
    }
  }

  const removed = [];
  for (const [bundleKey, expected] of bundleExpected) {
    for (const localSkill of local.skills) {
      if (localSkill.group === bundleKey && !expected.has(localSkill.name)) {
        removed.push({ target: localSkill.relPath, skillName: localSkill.name });
      }
    }
  }
  removed.sort((left, right) =>
    left.target < right.target ? -1 : left.target > right.target ? 1 : 0,
  );

  return { planned, statuses, removed, bundleExpected };
}

function buildCommitMessage({ added, removed, updated }) {
  const lines = ["chore: 同步 Skill"];
  if (!added.length && !removed.length && !updated.length) {
    return lines[0];
  }

  const appendSection = (title, items) => {
    if (!items.length) {
      return;
    }
    lines.push("", `${title}：`);
    for (const item of items) {
      lines.push(`- ${item.target}（${item.sourceLabel}）`);
    }
  };

  appendSection("新增", added);
  appendSection("删除", removed.map((item) => ({ ...item, sourceLabel: "上游已移除" })));
  appendSection("更新", updated);
  return lines.join("\n");
}

function buildJobSummary({ added, removed, updated }) {
  const lines = ["## Skill 同步结果", ""];
  lines.push(
    `- 新增：${added.length} 个；删除：${removed.length} 个；更新：${updated.length} 个`,
  );

  if (added.length) {
    lines.push("", "### 新增 Skill（请复核许可与命名）", "");
    for (const item of added) {
      lines.push(`- \`${item.target}\`（来源 \`${item.sourceLabel}\`）`);
    }
  }
  if (removed.length) {
    lines.push("", "### 已删除 Skill（上游已移除）", "");
    for (const item of removed) {
      lines.push(`- \`${item.target}\``);
    }
  }
  if (updated.length) {
    lines.push("", "### 已更新 Skill", "");
    for (const item of updated) {
      lines.push(`- \`${item.target}\`（来源 \`${item.sourceLabel}\`）`);
    }
  }
  if (!added.length && !removed.length && !updated.length) {
    lines.push("", "无变更。");
  }

  return `${lines.join("\n")}\n`;
}

async function appendGithubOutput(pairs) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) {
    return;
  }
  let text = "";
  for (const [key, value] of Object.entries(pairs)) {
    const stringValue = String(value);
    if (stringValue.includes("\n")) {
      text += `${key}<<__SKILLS_SYNC_EOF__\n${stringValue}\n__SKILLS_SYNC_EOF__\n`;
    } else {
      text += `${key}=${stringValue}\n`;
    }
  }
  await appendFile(outputFile, text, "utf8");
}

async function appendGithubSummary(summary) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryFile) {
    return;
  }
  await appendFile(summaryFile, summary, "utf8");
}

async function syncSources({ check, report }) {
  const sources = await loadSources(ROOT);
  const { statuses, removed, bundleExpected } = await planSync(sources);

  const added = [];
  const updated = [];
  const unchanged = [];

  for (const { plan, status } of statuses) {
    if (status === "added") {
      added.push(plan);
      console.log(`需要新增：${plan.target}（来源 ${plan.sourceLabel}）`);
    } else if (status === "updated") {
      updated.push(plan);
      console.log(`需要更新：${plan.target}`);
    } else {
      unchanged.push(plan);
      console.log(`已是最新：${plan.target}`);
    }
  }
  for (const item of removed) {
    console.log(`需要删除：${item.target}（上游已移除）`);
  }

  const changes = { added, removed, updated };

  if (check) {
    if (added.length || removed.length || updated.length) {
      fail("生成文件已过期，请运行：node scripts/sync-skills.mjs");
    }
    console.log(`检查通过：${unchanged.length} 个 Skill 均为最新`);
    return;
  }

  if (added.length || removed.length || updated.length) {
    // 整包目录按上游内容干净重建：先移除上游已不存在的 skill 目录。
    for (const bundleKey of bundleExpected.keys()) {
      const groupDir = join(ROOT, SKILLS_DIR, bundleKey);
      let entries;
      try {
        entries = await readdir(groupDir, { withFileTypes: true });
      } catch (error) {
        if (error.code === "ENOENT") {
          continue;
        }
        fail(`无法读取目录 ${groupDir}：${error.message}`);
      }
      for (const entry of entries) {
        if (
          IGNORED_METADATA.has(entry.name) ||
          (entry.isDirectory() && IGNORED_METADATA_DIRS.has(entry.name))
        ) {
          continue;
        }
        if (!bundleExpected.get(bundleKey).has(entry.name)) {
          await rm(join(groupDir, entry.name), { recursive: true, force: true });
        }
      }
    }

    for (const plan of [...added, ...updated]) {
      await writeTree(join(ROOT, plan.target), plan.files);
      if (added.includes(plan)) {
        console.log(`已新增：${plan.target}（${plan.files.size} 个文件）`);
      } else {
        console.log(`已写入：${plan.target}（${plan.files.size} 个文件）`);
      }
    }
    for (const item of removed) {
      console.log(`已删除：${item.target}（上游已移除）`);
    }

    console.log("");
    console.log("变更清单：");
    for (const item of added) {
      console.log(`  新增：${item.target}（来源 ${item.sourceLabel}）`);
    }
    for (const item of removed) {
      console.log(`  删除：${item.target}（上游已移除）`);
    }
    for (const item of updated) {
      console.log(`  更新：${item.target}`);
    }
  } else {
    console.log("同步完成：无变更");
  }

  if (report) {
    await appendGithubOutput({
      changed: String(added.length + removed.length + updated.length > 0),
      commit_message: buildCommitMessage(changes),
    });
    await appendGithubSummary(buildJobSummary(changes));
  }
}

// ---------------------------------------------------------------------------
// 安装
// ---------------------------------------------------------------------------

async function pathExists(pathname) {
  try {
    await lstat(pathname);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function nextBackupPath(backupRoot, skillName) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const candidate = join(
      backupRoot,
      suffix === 0 ? `${skillName}-${stamp}` : `${skillName}-${stamp}-${suffix}`,
    );
    if (!(await pathExists(candidate))) {
      return candidate;
    }
  }
  throw new Error(`无法为 ${skillName} 分配唯一的备份目录（${backupRoot}）`);
}

async function installSkillsToHome({ force = false } = {}) {
  const local = await scanLocalSkills(ROOT);
  if (local.errors.length) {
    fail(`本地 skills/ 结构校验失败：\n${local.errors.map((error) => `- ${error}`).join("\n")}`);
  }

  const targetRoot = join(homedir(), ".agents", "skills");
  const backupRoot = join(dirname(targetRoot), "skill-backups");
  const items = [];
  const conflicts = [];

  for (const skill of local.skills) {
    let tree;
    try {
      tree = await readTree(skill.absPath);
    } catch (error) {
      fail(`读取 ${skill.relPath} 失败：${error.message}`);
    }

    const destination = join(targetRoot, skill.name);
    const exists = await pathExists(destination);
    if (exists && (await treesEqual(skill.absPath, destination))) {
      items.push({ skill, tree, destination, action: "unchanged" });
      continue;
    }
    if (exists && !force) {
      conflicts.push({ skill, destination });
      continue;
    }
    items.push({ skill, tree, destination, action: exists ? "replace" : "install" });
  }

  if (conflicts.length > 0) {
    fail(
      `以下目标 Skill 目录已存在且内容与仓库源不同：\n${conflicts
        .map((item) => `- ${item.destination}（源：${item.skill.relPath}）`)
        .join(
          "\n",
        )}\n为保护本地修改，默认不覆盖。确认后请使用 --force；覆盖前原目录会备份到 ${backupRoot}。`,
    );
  }

  await mkdir(targetRoot, { recursive: true });

  let installed = 0;
  let replaced = 0;
  let unchanged = 0;
  for (const { skill, tree, destination, action } of items) {
    if (action === "unchanged") {
      console.log(`已是最新：${destination}`);
      unchanged += 1;
      continue;
    }

    const stagingRoot = await mkdtemp(join(dirname(targetRoot), ".skill-install-"));
    try {
      const staged = join(stagingRoot, skill.name);
      await copyTree(skill.absPath, staged, tree);
      if (action === "replace") {
        await mkdir(backupRoot, { recursive: true });
        const backup = await nextBackupPath(backupRoot, skill.name);
        await rename(destination, backup);
        try {
          await rename(staged, destination);
        } catch (error) {
          try {
            await rename(backup, destination);
          } catch {
            throw new Error(
              `替换 ${destination} 失败，且无法恢复原目录；原目录备份位于 ${backup}（${error.message}）`,
            );
          }
          throw error;
        }
        console.log(`已覆盖：${destination}（原目录已备份到 ${backup}）`);
        replaced += 1;
      } else {
        await rename(staged, destination);
        console.log(`已安装：${destination}（${tree.size} 个文件）`);
      }
      installed += 1;
    } finally {
      await rm(stagingRoot, { recursive: true, force: true });
    }
  }

  console.log(
    `安装完成：新增或覆盖 ${installed} 个（其中覆盖 ${replaced} 个），已是最新 ${unchanged} 个（共 ${local.skills.length} 个，目标 ${targetRoot}）`,
  );
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

async function main() {
  const { mode, force } = parseMode(process.argv.slice(2));

  switch (mode) {
    case "help":
      console.log(USAGE);
      return;
    case "assets": {
      const manifest = await writeAssets(ROOT);
      const fileCount = manifest.skills.length;
      console.log(`已生成 CLI 快照：${fileCount} 个 Skill（commit ${manifest.commit}）`);
      return;
    }
    case "assets-check": {
      const result = await checkAssets(ROOT);
      if (!result.ok) {
        for (const error of result.errors) {
          console.error(`- ${error}`);
        }
        fail("CLI 快照与 skills/ 不一致，请运行：node scripts/sync-skills.mjs --assets");
      }
      console.log("CLI 快照校验通过：与 skills/ 一致");
      return;
    }
    case "install":
      await installSkillsToHome({ force });
      return;
    case "check":
      await syncSources({ check: true, report: false });
      return;
    case "sync":
      await syncSources({ check: false, report: true });
      return;
    case "sync-install":
      await syncSources({ check: false, report: true });
      await installSkillsToHome({ force });
      return;
    default:
      throw new UsageError(`未知模式：${mode}`);
  }
}

main().catch((error) => {
  if (error instanceof UsageError) {
    console.error(`用法错误：${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
