// 上游 Skill 目录提取、同步规划、过期检查与镜像落盘。

import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { loadArchive } from "./archive.mjs";
import { rewriteSkillName } from "./frontmatter.mjs";
import { isSkillName, loadSources } from "./sources.mjs";
import { scanLocalSkills } from "./structure.mjs";
import { isIgnoredMetadata, treeMatches, writeTree } from "./tree.mjs";

const SKILLS_DIR = "skills";

function fail(message) {
  throw new Error(message);
}

function sourceLabel(entry, childName) {
  return `${entry.repo}@${entry.ref}:${entry.path}${childName ? `/${childName}` : ""}`;
}

/**
 * 列出整包目录下带 SKILL.md 的一级子目录（按名称排序）。
 */
export function listBundleSkillNames(archive, pathname, key) {
  const prefix = `${archive.root}/${pathname}/`;
  const candidates = new Set();

  for (const [entryPath, entry] of archive.entries) {
    if (!entryPath.startsWith(prefix)) {
      continue;
    }
    const relative = entryPath.slice(prefix.length);
    const segments = relative.split("/");
    const first = segments[0];
    if (!first || isIgnoredMetadata(first)) {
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

/**
 * 从归档中提取单个 Skill 目录，并规范化 SKILL.md frontmatter 的 name 字段。
 */
export function extractSkillDirectory(archive, pathname, name) {
  const sourceRoot = `${archive.root}/${pathname}`;
  const prefix = `${sourceRoot}/`;
  const files = new Map();

  for (const [entryPath, entry] of archive.entries) {
    if (!entryPath.startsWith(prefix)) {
      continue;
    }
    const relative = entryPath.slice(prefix.length);
    if (relative.split("/").some(isIgnoredMetadata)) {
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

/**
 * 基于 sources.json 与本地 skills/ 状态生成同步计划。
 */
export async function planSync(root, sources) {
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

  const local = await scanLocalSkills(root);
  if (local.errors.length) {
    fail(`本地 skills/ 结构校验失败：\n${local.errors.map((error) => `- ${error}`).join("\n")}`);
  }

  for (const localSkill of local.skills) {
    if (plannedByTarget.has(localSkill.relPath)) {
      continue;
    }
    if (bundleExpected.has(localSkill.group)) {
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
    } else if (await treeMatches(join(root, plan.target), plan.files)) {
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

/**
 * 执行上游同步或仅检查过期状态。
 */
export async function syncSources(root, { check = false } = {}) {
  const sources = await loadSources(root);
  const { statuses, removed, bundleExpected } = await planSync(root, sources);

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

  if (check) {
    if (added.length || removed.length || updated.length) {
      fail("生成文件已过期，请运行：node scripts/sync-skills.mjs");
    }
    console.log(`检查通过：${unchanged.length} 个 Skill 均为最新`);
    return;
  }

  if (added.length || removed.length || updated.length) {
    for (const bundleKey of bundleExpected.keys()) {
      const groupDir = join(root, SKILLS_DIR, bundleKey);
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
        if (isIgnoredMetadata(entry.name)) {
          continue;
        }
        if (!bundleExpected.get(bundleKey).has(entry.name)) {
          await rm(join(groupDir, entry.name), { recursive: true, force: true });
        }
      }
    }

    for (const plan of [...added, ...updated]) {
      await writeTree(join(root, plan.target), plan.files);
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
}
