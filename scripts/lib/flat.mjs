// 根 plugin.json 客户端（Agent Plugins 1.0.0）的扁平插件产物。
//
// 根清单规范只识别 `skills/<name>/SKILL.md` 一层结构，不递归分组目录，
// 因此由 CI 从 Git 跟踪的 skills/ 生成扁平产物并发布到独立分支 dist，
// 不把产物提交进 main。

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { buildAssets } from "./assets.mjs";
import { isIgnoredMetadata, normalizeMode, readTree, writeTree } from "./tree.mjs";

const execFileAsync = promisify(execFile);

export const FLAT_REQUIRED_FILES = [
  "plugin.json",
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
];
export const FLAT_TOP_LEVEL_PATHS = [
  ...FLAT_REQUIRED_FILES,
  "LICENSES",
  "assets",
];

const FLAT_README_NOTICE = [
  "> **This directory is a flattened plugin artifact generated automatically from `main`** for Agent Plugins clients that only discover `skills/<name>/SKILL.md`.",
  "> Do not edit files here directly. For source, issues, and contribution docs, see the [`main` branch](https://github.com/koco-co/skills).",
  "",
  "---",
  "",
  "",
].join("\n");

async function runGit(root, args) {
  const { stdout } = await execFileAsync("git", ["-C", root, ...args], {
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

async function listTrackedTopLevelFiles(root) {
  const stdout = await runGit(root, ["ls-files", "-z", "--", ...FLAT_TOP_LEVEL_PATHS]);
  const text = stdout.toString("utf8");
  return text ? text.split("\0").filter(Boolean) : [];
}

function assertSafeOutput(root, out) {
  const rootResolved = resolve(root);
  const outResolved = resolve(out);
  if (outResolved === rootResolved || outResolved.startsWith(`${rootResolved}${sep}`)) {
    throw new Error(`扁平产物输出目录必须位于仓库之外：${outResolved}`);
  }
  return outResolved;
}

/**
 * 计算扁平产物应包含的全部文件。
 * @returns {Promise<{ files: Map<string, {data: Buffer, mode: number}>, skills: Array<{name: string, group: string, description: string, platforms: string[]}> }>}
 */
export async function planFlatArtifact(root) {
  const { files: skillFiles, manifest } = await buildAssets(root);
  const files = new Map();

  for (const [path, entry] of skillFiles) {
    const match = /^skills\/[^/]+\/([^/]+)\/(.+)$/.exec(path);
    if (!match) {
      throw new Error(`无法解析 Skill 文件路径：${path}`);
    }
    const flatPath = `skills/${match[1]}/${match[2]}`;
    if (files.has(flatPath)) {
      throw new Error(`扁平产物出现重名 Skill：${match[1]}`);
    }
    files.set(flatPath, { data: entry.data, mode: entry.mode });
  }

  const trackedTop = (await listTrackedTopLevelFiles(root)).sort();
  if (trackedTop.some((path) => path.split("/").some((part) => isIgnoredMetadata(part)))) {
    throw new Error("仓库不应跟踪系统/缓存元数据文件（如 .DS_Store / Thumbs.db / desktop.ini / __pycache__）");
  }

  for (const path of trackedTop) {
    if (path === "README.md") {
      const original = await readFile(resolve(root, "README.md"), "utf8");
      files.set(path, {
        data: Buffer.from(`${FLAT_README_NOTICE}${original}`, "utf8"),
        mode: 0o644,
      });
      continue;
    }
    const absolute = resolve(root, ...path.split("/"));
    const [data, info] = await Promise.all([readFile(absolute), stat(absolute)]);
    files.set(path, { data, mode: normalizeMode(info.mode & 0o777) });
  }

  for (const required of FLAT_REQUIRED_FILES) {
    if (!files.has(required)) {
      throw new Error(`扁平产物缺少必需文件：${required}`);
    }
  }
  if (![...files.keys()].some((path) => path.startsWith("LICENSES/"))) {
    throw new Error("扁平产物缺少 LICENSES/ 目录中的许可证原文");
  }

  return { files, skills: manifest.skills };
}

async function outputKind(out) {
  let info;
  try {
    info = await lstat(out);
  } catch (error) {
    if (error.code === "ENOENT") {
      return "absent";
    }
    return "unknown";
  }

  if (info.isSymbolicLink() || !info.isDirectory()) {
    return "unknown";
  }

  try {
    const entries = await readdir(out, { withFileTypes: true });
    if (entries.length === 0) {
      return "empty";
    }

    const allowed = new Set([...FLAT_TOP_LEVEL_PATHS, "skills"]);
    for (const entry of entries) {
      if (
        !allowed.has(entry.name) ||
        (!entry.isFile() && !entry.isDirectory())
      ) {
        return "unknown";
      }
    }
    for (const required of FLAT_REQUIRED_FILES) {
      const entry = entries.find((item) => item.name === required);
      if (!entry?.isFile()) {
        return "unknown";
      }
    }

    const skillsEntry = entries.find((item) => item.name === "skills");
    if (!skillsEntry?.isDirectory()) {
      return "unknown";
    }
    const skillEntries = await readdir(join(out, "skills"), { withFileTypes: true });
    if (
      skillEntries.length === 0 ||
      skillEntries.some((entry) => !entry.isDirectory()) ||
      !(await Promise.all(
        skillEntries.map(async (entry) => {
          try {
            return (await lstat(join(out, "skills", entry.name, "SKILL.md"))).isFile();
          } catch {
            return false;
          }
        }),
      )).every(Boolean)
    ) {
      return "unknown";
    }

    const readme = await readFile(join(out, "README.md"), "utf8");
    if (!readme.startsWith(FLAT_README_NOTICE)) {
      return "unknown";
    }
    const plugin = JSON.parse(await readFile(join(out, "plugin.json"), "utf8"));
    if (
      !plugin ||
      typeof plugin !== "object" ||
      Array.isArray(plugin) ||
      plugin.name !== "agent-skills" ||
      Object.hasOwn(plugin, "skills")
    ) {
      return "unknown";
    }
    return "artifact";
  } catch {
    return "unknown";
  }
}

export async function buildFlatArtifact(root, out, options = {}) {
  const { force = false, writeTreeImpl = writeTree } = options;
  const outResolved = assertSafeOutput(root, out);
  const plan = await planFlatArtifact(root);

  const kind = await outputKind(outResolved);
  if (kind === "unknown" && !force) {
    throw new Error(
      `拒绝覆盖已有路径：${outResolved} 非空且不是本工具生成的扁平插件产物。确认内容后可使用 --force 显式覆盖，或改用其他输出目录`,
    );
  }

  const parent = dirname(outResolved);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, `.${basename(outResolved)}.tmp-`));
  const backup = join(
    parent,
    `.${basename(outResolved)}.backup-${process.pid}-${randomBytes(6).toString("hex")}`,
  );
  let movedOriginal = false;
  let installed = false;

  try {
    await writeTreeImpl(staging, plan.files);
    if (kind !== "absent") {
      await rename(outResolved, backup);
      movedOriginal = true;
      try {
        await rename(staging, outResolved);
      } catch (error) {
        await rename(backup, outResolved);
        movedOriginal = false;
        throw error;
      }
    } else {
      await rename(staging, outResolved);
    }
    installed = true;
  } finally {
    if (!installed && movedOriginal) {
      try {
        await rename(backup, outResolved);
        movedOriginal = false;
      } catch {
        // Keep the backup in place rather than deleting the only remaining copy.
      }
    }
    await rm(staging, { recursive: true, force: true });
  }

  if (movedOriginal) {
    await rm(backup, { recursive: true, force: true });
  }
  return { out: outResolved, skillCount: plan.skills.length, fileCount: plan.files.size };
}

const FORBIDDEN_SEGMENTS = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".cache",
]);

function forbiddenReason(path) {
  if (path.split("/").some((part) => FORBIDDEN_SEGMENTS.has(part))) {
    return "包含禁止分发的私有/缓存路径";
  }
  const base = path.split("/").pop();
  if (base === ".env" || base.startsWith(".env.")) {
    return "包含 .env 环境文件";
  }
  if (base === ".gitkeep") {
    return "包含不应分发的占位文件";
  }
  if (isIgnoredMetadata(base)) {
    return "包含系统或缓存元数据文件";
  }
  return null;
}

/**
 * 校验扁平产物与仓库跟踪内容完全一致，并检查结构、许可与禁止项。
 */
export async function checkFlatArtifact(root, out) {
  const errors = [];
  let plan;
  try {
    plan = await planFlatArtifact(root);
  } catch (error) {
    return { ok: false, errors: [`无法计算期望产物：${error.message}`], skillCount: 0, fileCount: 0 };
  }

  let actual;
  try {
    actual = await readTree(out);
  } catch (error) {
    return {
      ok: false,
      errors: [`无法读取扁平产物目录 ${out}：${error.message}`],
      skillCount: 0,
      fileCount: 0,
    };
  }

  for (const path of actual.keys()) {
    const reason = forbiddenReason(path);
    if (reason) {
      errors.push(`${path}：${reason}`);
    }
  }

  for (const path of plan.files.keys()) {
    if (!actual.has(path)) {
      errors.push(`缺少文件：${path}`);
    }
  }
  for (const path of actual.keys()) {
    if (!plan.files.has(path)) {
      errors.push(`多余文件：${path}`);
    }
  }

  for (const [path, expected] of plan.files) {
    const actualMode = actual.get(path);
    if (actualMode === undefined) {
      continue;
    }
    if (actualMode !== expected.mode) {
      errors.push(`文件权限不一致：${path}（期望 ${expected.mode.toString(8)}，实际 ${actualMode.toString(8)}）`);
    }
    const content = await readFile(resolve(out, ...path.split("/")));
    if (!content.equals(expected.data)) {
      errors.push(`文件内容与仓库不一致：${path}`);
    }
  }

  const expectedNames = [...new Set(plan.skills.map((skill) => skill.name))].sort();
  const actualNames = [
    ...new Set(
      [...actual.keys()]
        .filter((path) => path.startsWith("skills/"))
        .map((path) => path.split("/")[1])
        .filter(Boolean),
    ),
  ].sort();

  if (actualNames.join("\0") !== expectedNames.join("\0")) {
    errors.push(
      `Skill 名单不一致（期望 ${expectedNames.length} 个：${expectedNames.join(", ")}；实际 ${actualNames.length} 个：${actualNames.join(", ")}）`,
    );
  }
  for (const name of expectedNames) {
    if (!actual.has(`skills/${name}/SKILL.md`)) {
      errors.push(`Skill 缺少顶层 SKILL.md：skills/${name}/SKILL.md`);
    }
  }
  for (const path of actual.keys()) {
    if (/^skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(path)) {
      errors.push(`发现超过一层的嵌套 Skill：${path}`);
    }
  }

  for (const required of ["LICENSE", "THIRD_PARTY_NOTICES.md", "plugin.json", "README.md"]) {
    if (!actual.has(required)) {
      errors.push(`缺少必需文件：${required}`);
    }
  }
  if (![...actual.keys()].some((path) => path.startsWith("LICENSES/"))) {
    errors.push("缺少 LICENSES/ 目录中的许可证原文");
  }

  if (actual.has("plugin.json")) {
    try {
      const plugin = JSON.parse(
        await readFile(resolve(out, "plugin.json"), "utf8"),
      );
      if (Object.prototype.hasOwnProperty.call(plugin, "skills")) {
        errors.push("根 plugin.json 不应声明 skills 字段（Agent Plugins 规范会忽略并告警）");
      }
      if (plugin.name !== "agent-skills") {
        errors.push("根 plugin.json 的 name 必须为 agent-skills");
      }
    } catch (error) {
      errors.push(`根 plugin.json 无法解析：${error.message}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    skillCount: plan.skills.length,
    fileCount: plan.files.size,
  };
}
