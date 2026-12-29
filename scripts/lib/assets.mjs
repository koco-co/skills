// CLI 内置快照的生成与校验。
//
// 快照只收 Git 跟踪的文件：文件清单来自 `git ls-files -- skills`，内容取工作树。
// 本机私有且被忽略的 skill（以及任何未跟踪文件）不会进入 `cli/assets/`。

import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseFrontmatter } from "./frontmatter.mjs";
import { PRIVATE_GROUP, PRIVATE_PLACEHOLDER } from "./sources.mjs";
import { scanLocalSkills } from "./structure.mjs";
import { normalizeMode, readTree, writeTree } from "./tree.mjs";

const execFileAsync = promisify(execFile);

export const ASSETS_DIR = "cli/assets";
export const SNAPSHOT_FILE = "snapshot.json";
export const SNAPSHOT_SCHEMA_VERSION = 1;

async function runGit(root, args) {
  const { stdout } = await execFileAsync("git", ["-C", root, ...args], {
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

async function listTrackedSkillFiles(root) {
  let stdout;
  try {
    stdout = await runGit(root, ["ls-files", "-z", "--", "skills"]);
  } catch (error) {
    throw new Error(`无法读取 Git 跟踪文件列表（需要 Git 仓库）：${error.message}`);
  }
  const text = stdout.toString("utf8");
  if (!text) {
    return [];
  }
  return text
    .split("\0")
    .filter(Boolean)
    .filter((path) => path.startsWith("skills/") && path !== "skills/README.md")
    .sort();
}

async function readHeadCommit(root) {
  try {
    const stdout = await runGit(root, ["rev-parse", "HEAD"]);
    return stdout.toString("utf8").trim() || "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * 由 SKILL.md 的 compatibility 推导平台列表：
 * 含 macOS/Mac 且不含 Linux/Windows 时限制为 darwin，否则为空数组（全平台）。
 */
export function computePlatforms(compatibility) {
  if (typeof compatibility !== "string" || compatibility === "") {
    return [];
  }
  const mentionsMac = compatibility.includes("macOS") || compatibility.includes("Mac");
  const mentionsOther = compatibility.includes("Linux") || compatibility.includes("Windows");
  return mentionsMac && !mentionsOther ? ["darwin"] : [];
}

/**
 * 从 Git 跟踪文件构建期望快照。
 * @returns {Promise<{ files: Map<string, {data: Buffer, mode: number}>, manifest: object }>}
 */
export async function buildAssets(root, options = {}) {
  const { now = new Date() } = options;
  const scan = await scanLocalSkills(root);
  if (scan.errors.length) {
    throw new Error(`skills/ 结构校验失败：\n${scan.errors.map((error) => `- ${error}`).join("\n")}`);
  }

  const skillByPath = new Map(scan.skills.map((skill) => [skill.relPath, skill]));
  const trackedFiles = await listTrackedSkillFiles(root);
  const privatePlaceholder = `skills/${PRIVATE_GROUP}/${PRIVATE_PLACEHOLDER}`;
  if (!trackedFiles.includes(privatePlaceholder)) {
    throw new Error(`skills/${PRIVATE_GROUP}/ 缺少 Git 跟踪的占位文件：${PRIVATE_PLACEHOLDER}`);
  }
  const trackedBySkill = new Map();

  for (const path of trackedFiles) {
    if (path === privatePlaceholder) {
      continue;
    }
    if (path.startsWith(`skills/${PRIVATE_GROUP}/`)) {
      throw new Error(
        `skills/${PRIVATE_GROUP}/ 仅允许 Git 跟踪占位文件 ${PRIVATE_PLACEHOLDER}，发现：${path}`,
      );
    }
    const match = path.match(/^(skills\/[^/]+\/[^/]+)\/(.+)$/);
    if (!match || !skillByPath.has(match[1])) {
      throw new Error(`skills/ 下存在不属于任何有效 skill 的跟踪文件：${path}`);
    }
    const list = trackedBySkill.get(match[1]) ?? [];
    list.push(path);
    trackedBySkill.set(match[1], list);
  }

  const files = new Map();
  const skills = [];

  for (const skill of scan.skills) {
    const tracked = trackedBySkill.get(skill.relPath);
    if (!tracked || tracked.length === 0) {
      // 未跟踪的 skill（例如本机私有 skill）不进入快照。
      continue;
    }

    const skillFile = `${skill.relPath}/SKILL.md`;
    if (!tracked.includes(skillFile)) {
      throw new Error(`Skill 缺少 Git 跟踪的 SKILL.md：${skill.relPath}`);
    }

    let skillText;
    try {
      skillText = await readFile(join(root, ...skillFile.split("/")), "utf8");
    } catch (error) {
      throw new Error(`无法读取 ${skillFile}：${error.message}`);
    }

    let meta;
    try {
      meta = parseFrontmatter(skillText);
    } catch (error) {
      throw new Error(`${skillFile}：${error.message}`);
    }
    if (meta.name !== skill.name) {
      throw new Error(
        `${skillFile} 的 frontmatter name 必须与目录名一致：期望 ${skill.name}，实际 ${JSON.stringify(meta.name ?? null)}`,
      );
    }
    if (typeof meta.description !== "string" || meta.description.trim() === "") {
      throw new Error(`${skillFile} 的 frontmatter 缺少 description`);
    }

    skills.push({
      name: skill.name,
      group: skill.group,
      description: meta.description,
      platforms: computePlatforms(meta.compatibility),
    });

    for (const path of [...tracked].sort()) {
      const absolute = join(root, ...path.split("/"));
      let data;
      let mode;
      try {
        [data, mode] = await Promise.all([readFile(absolute), stat(absolute).then((info) => info.mode & 0o777)]);
      } catch (error) {
        throw new Error(`无法读取跟踪文件 ${path}（可能已被删除）：${error.message}`);
      }
      if (typeof data === "string") {
        throw new Error(`读取跟踪文件失败：${path}`);
      }
      files.set(path, { data, mode: normalizeMode(mode) });
    }
  }

  skills.sort((left, right) => {
    if (left.group !== right.group) {
      return left.group < right.group ? -1 : 1;
    }
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  });

  return {
    files,
    manifest: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      commit: await readHeadCommit(root),
      generatedAt: new Date(now).toISOString(),
      skills,
    },
  };
}

export async function writeAssets(root, options = {}) {
  const { files, manifest } = await buildAssets(root, options);
  const assetsRoot = join(root, ASSETS_DIR);
  await writeTree(assetsRoot, files);
  await writeFile(
    join(assetsRoot, SNAPSHOT_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  return manifest;
}

export async function checkAssets(root) {
  let expected;
  try {
    expected = await buildAssets(root);
  } catch (error) {
    return { ok: false, errors: [error.message] };
  }

  const assetsRoot = join(root, ASSETS_DIR);
  let actual;
  try {
    actual = await readTree(assetsRoot);
  } catch (error) {
    if (error.code === "ENOENT") {
      return {
        ok: false,
        errors: ["CLI 快照尚未生成，请运行：node scripts/sync-skills.mjs --assets"],
      };
    }
    return { ok: false, errors: [`无法读取 CLI 快照：${error.message}`] };
  }

  const errors = [];
  const actualFiles = new Map(
    [...actual.entries()].filter(([path]) => path !== SNAPSHOT_FILE),
  );

  for (const path of expected.files.keys()) {
    if (!actualFiles.has(path)) {
      errors.push(`快照缺少文件：${path}`);
    }
  }
  for (const path of actualFiles.keys()) {
    if (!expected.files.has(path)) {
      errors.push(`快照包含多余文件：${path}`);
    }
  }

  for (const [path, expectedFile] of expected.files) {
    if (!actualFiles.has(path)) {
      continue;
    }
    if (actualFiles.get(path) !== expectedFile.mode) {
      errors.push(`快照文件权限不一致：${path}`);
    }
    let actualContent;
    try {
      actualContent = await readFile(join(assetsRoot, ...path.split("/")));
    } catch (error) {
      errors.push(`无法读取快照文件 ${path}：${error.message}`);
      continue;
    }
    if (!actualContent.equals(expectedFile.data)) {
      errors.push(`快照文件内容不一致：${path}`);
    }
  }

  if (!actual.has(SNAPSHOT_FILE)) {
    errors.push("快照缺少清单文件：snapshot.json");
  } else {
    let manifest;
    try {
      const text = await readFile(join(assetsRoot, SNAPSHOT_FILE), "utf8");
      manifest = JSON.parse(text);
    } catch (error) {
      errors.push(`snapshot.json 解析失败：${error.message}`);
    }
    if (manifest) {
      if (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
        errors.push(
          `snapshot.json 的 schemaVersion 应为 ${SNAPSHOT_SCHEMA_VERSION}，实际为 ${JSON.stringify(manifest.schemaVersion)}`,
        );
      }
      if (JSON.stringify(manifest.skills) !== JSON.stringify(expected.manifest.skills)) {
        errors.push("snapshot.json 的 skill 元数据与 skills/ 不一致，请重新生成快照");
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
