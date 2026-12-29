// Plugin 清单（plugin.json、.claude-plugin/plugin.json）动态字段的推导、生成与校验。
//
// 公开分组与 Skill 清单均以 skills/ 目录扫描结果为准（排除本机私有分组 private）：
// - .claude-plugin/plugin.json 的 `skills` 为排序后的 `./skills/<group>` 数组；
// - 两个清单的 `keywords` 为基础关键词 + 排序后的全部公开 Skill 名（去重）。

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PRIVATE_GROUP } from "./sources.mjs";
import { scanLocalSkills } from "./structure.mjs";

export const ROOT_PLUGIN_FILE = "plugin.json";
export const CLAUDE_PLUGIN_FILE = ".claude-plugin/plugin.json";
export const BASE_PLUGIN_KEYWORDS = Object.freeze([
  "agent-skills",
  "curated",
  "skills",
  "cli",
]);

function dedupe(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/**
 * 由目录扫描结果推导 Plugin 清单的 `skills` 与 `keywords` 字段。
 */
export function buildExpectedManifestFields(scan) {
  const publicGroups = [...new Set(scan.groups.filter((group) => group !== PRIVATE_GROUP))].sort();
  const publicSkillNames = [
    ...new Set(
      scan.skills
        .filter((skill) => skill.group !== PRIVATE_GROUP)
        .map((skill) => skill.name),
    ),
  ].sort();

  const skills = publicGroups.map((group) => `./skills/${group}`);
  const keywords = dedupe([
    BASE_PLUGIN_KEYWORDS[0],
    ...publicSkillNames,
    ...BASE_PLUGIN_KEYWORDS.slice(1),
  ]);

  return { skills, keywords, publicGroups, publicSkillNames };
}

function sameStringArray(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) {
    return false;
  }
  return actual.every((item, index) => item === expected[index]);
}

async function readJsonFile(root, relativePath) {
  const text = await readFile(join(root, ...relativePath.split("/")), "utf8");
  return JSON.parse(text);
}

/**
 * 校验两个 Plugin 清单中的动态字段（skills / keywords）是否与目录扫描一致。
 */
export function validateManifestDynamicFields(rootPlugin, claudePlugin, scan) {
  const errors = [];
  const expected = buildExpectedManifestFields(scan);

  if (rootPlugin !== null && rootPlugin && typeof rootPlugin === "object" && !Array.isArray(rootPlugin)) {
    if (!sameStringArray(rootPlugin.keywords, expected.keywords)) {
      errors.push(
        `${ROOT_PLUGIN_FILE} 的 keywords 与 skills/ 扫描结果不一致，请运行：node scripts/sync-manifests.mjs`,
      );
    }
  }

  if (claudePlugin !== null && claudePlugin && typeof claudePlugin === "object" && !Array.isArray(claudePlugin)) {
    if (!sameStringArray(claudePlugin.skills, expected.skills)) {
      errors.push(
        `${CLAUDE_PLUGIN_FILE} 的 skills 与 skills/ 分组不一致，请运行：node scripts/sync-manifests.mjs`,
      );
    }
    if (!sameStringArray(claudePlugin.keywords, expected.keywords)) {
      errors.push(
        `${CLAUDE_PLUGIN_FILE} 的 keywords 与 skills/ 扫描结果不一致，请运行：node scripts/sync-manifests.mjs`,
      );
    }
  }

  return errors;
}

/**
 * 校验仓库内两个 Plugin 清单的动态字段。
 */
export async function checkManifests(root) {
  const scan = await scanLocalSkills(root);
  if (scan.errors.length > 0) {
    return {
      ok: false,
      errors: scan.errors.map((error) => `skills/ 结构错误：${error}`),
    };
  }

  const errors = [];
  let rootPlugin = null;
  let claudePlugin = null;
  try {
    rootPlugin = await readJsonFile(root, ROOT_PLUGIN_FILE);
  } catch (error) {
    errors.push(`无法读取 ${ROOT_PLUGIN_FILE}：${error.message}`);
  }
  try {
    claudePlugin = await readJsonFile(root, CLAUDE_PLUGIN_FILE);
  } catch (error) {
    errors.push(`无法读取 ${CLAUDE_PLUGIN_FILE}：${error.message}`);
  }

  errors.push(...validateManifestDynamicFields(rootPlugin, claudePlugin, scan));
  return { ok: errors.length === 0, errors };
}

/**
 * 按 skills/ 目录扫描结果更新 plugin.json 与 .claude-plugin/plugin.json 的动态字段。
 */
export async function writeManifests(root) {
  const scan = await scanLocalSkills(root);
  if (scan.errors.length > 0) {
    throw new Error(`skills/ 结构校验失败：\n${scan.errors.map((error) => `- ${error}`).join("\n")}`);
  }

  const expected = buildExpectedManifestFields(scan);
  const rootPlugin = await readJsonFile(root, ROOT_PLUGIN_FILE);
  const claudePlugin = await readJsonFile(root, CLAUDE_PLUGIN_FILE);

  const nextRootPlugin = {
    ...rootPlugin,
    keywords: expected.keywords,
  };
  const nextClaudePlugin = {
    ...claudePlugin,
    keywords: expected.keywords,
    skills: expected.skills,
  };

  await writeFile(
    join(root, ...ROOT_PLUGIN_FILE.split("/")),
    `${JSON.stringify(nextRootPlugin, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    join(root, ...CLAUDE_PLUGIN_FILE.split("/")),
    `${JSON.stringify(nextClaudePlugin, null, 2)}\n`,
    "utf8",
  );

  return expected;
}
