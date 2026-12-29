#!/usr/bin/env node
// 仓库结构与清单一致性校验（离线，不联网、不碰 $HOME）。
//
// 校验内容：
// - sources.json 格式（由 scripts/lib/sources.mjs 负责）；
// - skills/<group>/<skill>/ 两级结构、SKILL.md 存在性与名称唯一；
// - 每个 SKILL.md 的 frontmatter name 与目录名一致、description 非空；
// - sources.json 登记的条目已落盘；
// - .claude-plugin/plugin.json 的 skills 数组与 skills/* 分组一致；
// - 三个 Plugin Manifest 的基本字段与版本一致。

import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFrontmatter } from "./lib/frontmatter.mjs";
import {
  LOCAL_GROUPS,
  PRIVATE_GROUP,
  PRIVATE_PLACEHOLDER,
  PUBLIC_GROUPS,
  isGroupName,
  readSources,
} from "./lib/sources.mjs";
import { scanLocalSkills } from "./lib/structure.mjs";

const CLIENT_SKILLS_PATTERN = /^\.\/skills\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

async function readJson(root, relativePath, errors) {
  let text;
  try {
    text = await readFile(join(root, ...relativePath.split("/")), "utf8");
  } catch (error) {
    errors.push(`无法读取 ${relativePath}：${error.message}`);
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    errors.push(`${relativePath} 不是合法的 JSON：${error.message}`);
    return null;
  }
}

function validateManifestBasics(manifest, relativePath, errors) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    errors.push(`${relativePath} 必须是 JSON 对象`);
    return false;
  }
  if (manifest.name !== "agent-skills") {
    errors.push(`${relativePath} 的 name 必须为 agent-skills`);
  }
  if (typeof manifest.version !== "string" || !SEMVER_PATTERN.test(manifest.version)) {
    errors.push(`${relativePath} 的 version 必须是合法的语义化版本`);
  }
  if (typeof manifest.description !== "string" || manifest.description.trim() === "") {
    errors.push(`${relativePath} 缺少 description`);
  }
  return true;
}

/**
 * 校验仓库结构与清单一致性，返回所有错误。
 * @returns {Promise<{ errors: string[], skillCount: number, groupCount: number }>}
 */
export async function validateRepository(root) {
  const errors = [];

  const { entries: sources, errors: sourceErrors } = await readSources(root);
  errors.push(...sourceErrors);

  const local = await scanLocalSkills(root);
  errors.push(...local.errors);

  try {
    await access(join(root, "skills", PRIVATE_GROUP, PRIVATE_PLACEHOLDER));
  } catch {
    errors.push(`缺少本机私有目录占位文件：skills/${PRIVATE_GROUP}/${PRIVATE_PLACEHOLDER}`);
  }

  const allowedGroups = new Set([
    ...LOCAL_GROUPS,
    ...sources.filter((entry) => entry.kind === "bundle").map((entry) => entry.key),
  ]);
  for (const group of local.groups) {
    if (!allowedGroups.has(group)) {
      errors.push(
        `未知分组目录：skills/${group}；仅允许公开分组 ${PUBLIC_GROUPS.join("、")}、本机分组 ${PRIVATE_GROUP} 及 sources.json 登记的整包目录`,
      );
    }
  }

  // 每个 SKILL.md 的 frontmatter 基本检查。
  for (const skill of local.skills) {
    let text;
    try {
      text = await readFile(join(root, ...skill.relPath.split("/"), "SKILL.md"), "utf8");
    } catch {
      // 缺少 SKILL.md 已由结构扫描报错。
      continue;
    }
    let meta;
    try {
      meta = parseFrontmatter(text);
    } catch (error) {
      errors.push(`${skill.relPath}/SKILL.md：${error.message}`);
      continue;
    }
    if (meta.name !== skill.name) {
      errors.push(
        `${skill.relPath}/SKILL.md 的 frontmatter name 必须与目录名一致（期望 ${skill.name}，实际 ${JSON.stringify(meta.name ?? null)}）`,
      );
    }
    if (typeof meta.description !== "string" || meta.description.trim() === "") {
      errors.push(`${skill.relPath}/SKILL.md 的 frontmatter 缺少 description`);
    }
  }

  // sources.json 中登记的条目必须已经同步落盘。
  const skillsByPath = new Map(local.skills.map((skill) => [skill.relPath, skill]));
  for (const entry of sources) {
    if (entry.kind === "single") {
      if (!skillsByPath.has(entry.target)) {
        errors.push(`sources.json 中单 skill 条目 ${entry.key} 尚未生成：${entry.target}`);
      }
    } else {
      if (!local.groups.includes(entry.key)) {
        errors.push(`sources.json 中整包条目 ${entry.key} 尚未生成：${entry.target}`);
      } else if (!local.skills.some((skill) => skill.group === entry.key)) {
        errors.push(`sources.json 中整包条目 ${entry.key} 的目录下没有任何 Skill：${entry.target}`);
      }
    }
  }

  // 三个 Manifest。
  const rootPlugin = await readJson(root, "plugin.json", errors);
  const claudePlugin = await readJson(root, ".claude-plugin/plugin.json", errors);
  const marketplace = await readJson(root, ".claude-plugin/marketplace.json", errors);

  const rootValid = rootPlugin !== null && validateManifestBasics(rootPlugin, "plugin.json", errors);
  const claudeValid =
    claudePlugin !== null &&
    validateManifestBasics(claudePlugin, ".claude-plugin/plugin.json", errors);

  if (rootValid && claudeValid) {
    if (rootPlugin.version !== claudePlugin.version) {
      errors.push(
        `plugin.json 与 .claude-plugin/plugin.json 的 version 不一致（${rootPlugin.version} / ${claudePlugin.version}）`,
      );
    }
    if (rootPlugin.description !== claudePlugin.description) {
      errors.push("plugin.json 与 .claude-plugin/plugin.json 的 description 不一致");
    }
  }

  if (claudePlugin !== null) {
    if (!Array.isArray(claudePlugin.skills)) {
      errors.push(".claude-plugin/plugin.json 的 skills 必须是数组");
    } else {
      const declaredGroups = new Set();
      for (const item of claudePlugin.skills) {
        if (typeof item !== "string" || !CLIENT_SKILLS_PATTERN.test(item)) {
          errors.push(
            `.claude-plugin/plugin.json 的 skills 项必须形如 ./skills/<group>：${JSON.stringify(item)}`,
          );
          continue;
        }
        const group = item.match(CLIENT_SKILLS_PATTERN)[1];
        if (!isGroupName(group)) {
          errors.push(`.claude-plugin/plugin.json 的 skills 项包含非法分组名：${item}`);
          continue;
        }
        if (declaredGroups.has(group)) {
          errors.push(`.claude-plugin/plugin.json 的 skills 重复声明分组：${item}`);
          continue;
        }
        if (group === PRIVATE_GROUP) {
          errors.push(
            `.claude-plugin/plugin.json 的 skills 不得包含本机私有分组：./skills/${PRIVATE_GROUP}`,
          );
          continue;
        }
        declaredGroups.add(group);
      }

      const actualGroups = new Set(
        local.groups.filter((group) => group !== PRIVATE_GROUP && allowedGroups.has(group)),
      );
      for (const group of [...actualGroups].sort()) {
        if (!declaredGroups.has(group)) {
          errors.push(
            `.claude-plugin/plugin.json 的 skills 缺少分组：./skills/${group}`,
          );
        }
      }
      for (const group of [...declaredGroups].sort()) {
        if (!actualGroups.has(group)) {
          errors.push(
            `.claude-plugin/plugin.json 的 skills 指向不存在的分组：./skills/${group}`,
          );
        }
      }
    }
  }

  if (marketplace !== null) {
    if (!marketplace || typeof marketplace !== "object" || Array.isArray(marketplace)) {
      errors.push(".claude-plugin/marketplace.json 必须是 JSON 对象");
    } else {
      const plugins = Array.isArray(marketplace.plugins) ? marketplace.plugins : [];
      if (!plugins.length) {
        errors.push(".claude-plugin/marketplace.json 缺少 plugins 条目");
      }
      const plugin = plugins.find((item) => item && item.name === "agent-skills");
      if (!plugin) {
        errors.push('.claude-plugin/marketplace.json 的 plugins 缺少 name 为 agent-skills 的条目');
      } else {
        if (plugin.source !== "./") {
          errors.push('.claude-plugin/marketplace.json 中 agent-skills 的 source 必须为 "./"');
        }
        if (plugin.version !== undefined) {
          if (typeof plugin.version !== "string" || !SEMVER_PATTERN.test(plugin.version)) {
            errors.push(".claude-plugin/marketplace.json 中 agent-skills 的 version 必须是合法的语义化版本");
          } else if (rootValid && plugin.version !== rootPlugin.version) {
            errors.push(
              `.claude-plugin/marketplace.json 中 agent-skills 的 version 与 plugin.json 不一致（${plugin.version} / ${rootPlugin.version}）`,
            );
          }
        }
      }
    }
  }

  return {
    errors,
    skillCount: local.skills.length,
    groupCount: local.groups.length,
  };
}

async function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const { errors, skillCount, groupCount } = await validateRepository(root);
  if (errors.length) {
    console.error("仓库结构校验失败：");
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`仓库结构校验通过：${skillCount} 个 Skill，${groupCount} 个分组`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
