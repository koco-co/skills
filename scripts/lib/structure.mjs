// `skills/` 两级结构扫描与校验。
//
// 结构固定为 `skills/<group>/<skill>/`：
// - `skills/` 根下只允许 group 目录；
// - group 目录本身不得含 `SKILL.md`，只允许 skill 目录；
// - 每个 skill 目录必须有 `SKILL.md`，且不允许更深层的 `SKILL.md`；
// - skill 名全仓唯一。

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  IGNORED_METADATA,
  IGNORED_METADATA_DIRS,
  PRIVATE_GROUP,
  PRIVATE_PLACEHOLDER,
  SKILL_NAME_MAX_LENGTH,
  isGroupName,
  isSkillName,
} from "./sources.mjs";

function isIgnored(name, isDirectory) {
  return IGNORED_METADATA.has(name) || (isDirectory && IGNORED_METADATA_DIRS.has(name));
}

function byName(left, right) {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * 扫描本地 skills/ 目录，返回分组、skill 列表与全部结构错误。
 * 不抛错；目录不存在也会作为错误返回。
 * @returns {Promise<{ groups: string[], skills: Array<{name:string,group:string,relPath:string,absPath:string}>, errors: string[] }>}
 */
export async function scanLocalSkills(root) {
  const errors = [];
  const groups = [];
  const skills = [];
  const seenNames = new Map();
  const skillsRoot = join(root, "skills");

  let rootEntries;
  try {
    rootEntries = await readdir(skillsRoot, { withFileTypes: true });
  } catch (error) {
    errors.push(
      error.code === "ENOENT"
        ? "skills/ 目录不存在"
        : `无法读取 skills/ 目录：${error.message}`,
    );
    return { groups, skills, errors };
  }
  rootEntries.sort(byName);

  for (const entry of rootEntries) {
    if (isIgnored(entry.name, entry.isDirectory())) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      errors.push(`skills/ 下不支持符号链接：skills/${entry.name}`);
      continue;
    }
    if (!entry.isDirectory()) {
      if (entry.name === "README.md" && entry.isFile()) {
        continue;
      }
      errors.push(`skills/ 根目录只允许分组目录：skills/${entry.name}`);
      continue;
    }

    const group = entry.name;
    if (!isGroupName(group)) {
      errors.push(
        `分组名不合法：${group}（仅小写字母、数字与连字符，例如 develop、docs、plan、agent）`,
      );
      continue;
    }
    groups.push(group);

    const groupDir = join(skillsRoot, group);
    let childEntries;
    try {
      childEntries = await readdir(groupDir, { withFileTypes: true });
    } catch (error) {
      errors.push(`无法读取分组目录 skills/${group}：${error.message}`);
      continue;
    }
    childEntries.sort(byName);

    for (const child of childEntries) {
      if (isIgnored(child.name, child.isDirectory())) {
        continue;
      }
      const groupRel = `skills/${group}/${child.name}`;

      if (child.isSymbolicLink()) {
        errors.push(`不支持符号链接：${groupRel}`);
        continue;
      }
      if (!child.isDirectory()) {
        if (group === PRIVATE_GROUP && child.name === PRIVATE_PLACEHOLDER) {
          continue;
        }
        if (child.name === "SKILL.md") {
          errors.push(`group 目录不得包含 SKILL.md：${groupRel}`);
        } else {
          errors.push(`group 目录下只允许 skill 目录：${groupRel}`);
        }
        continue;
      }

      const name = child.name;
      if (!isSkillName(name)) {
        errors.push(
          `Skill 名不合法：${groupRel}（仅小写字母、数字与连字符，且不超过 ${SKILL_NAME_MAX_LENGTH} 个字符）`,
        );
        continue;
      }

      let hasSkillFile = false;

      async function walk(absoluteDirectory, relativeDirectory) {
        let entries;
        try {
          entries = await readdir(absoluteDirectory, { withFileTypes: true });
        } catch (error) {
          errors.push(`无法读取目录 ${relativeDirectory}：${error.message}`);
          return;
        }
        entries.sort(byName);

        for (const item of entries) {
          if (isIgnored(item.name, item.isDirectory())) {
            continue;
          }
          const relative = `${relativeDirectory}/${item.name}`;
          const absolute = join(absoluteDirectory, item.name);

          if (item.isSymbolicLink()) {
            errors.push(`不支持符号链接：${relative}`);
            continue;
          }
          if (item.isDirectory()) {
            if (item.name === "SKILL.md") {
              errors.push(`Skill 目录内不允许更深层的 SKILL.md：${relative}`);
              continue;
            }
            await walk(absolute, relative);
            continue;
          }
          if (item.isFile()) {
            if (item.name === "SKILL.md") {
              if (relativeDirectory === groupRel) {
                hasSkillFile = true;
              } else {
                errors.push(`不允许更深层的 skill（发现嵌套 SKILL.md）：${relative}`);
              }
            }
            continue;
          }
          errors.push(`Skill 目录中存在不支持的文件类型：${relative}`);
        }
      }

      await walk(join(groupDir, name), groupRel);

      if (!hasSkillFile) {
        errors.push(`Skill 目录缺少 SKILL.md：${groupRel}`);
      }

      if (seenNames.has(name)) {
        errors.push(
          `Skill 名重复：${name} 同时存在于 ${seenNames.get(name)} 与 ${groupRel}`,
        );
      } else {
        seenNames.set(name, groupRel);
      }

      skills.push({
        name,
        group,
        relPath: groupRel,
        absPath: join(groupDir, name),
      });
    }
  }

  groups.sort();
  skills.sort((left, right) => {
    if (left.group !== right.group) {
      return left.group < right.group ? -1 : 1;
    }
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
  });

  return { groups, skills, errors };
}
