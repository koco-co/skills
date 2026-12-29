// `sources.json` 的格式校验与解析。
//
// 条目分两类：
// - 有 `group`：单 skill，键名是 skill 名，落地 `skills/<group>/<key>/`。
// - 无 `group`：整包，键名是 group 名，落地 `skills/<key>/<skill>/`。

import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX_LENGTH = 64;
export const REPO_NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const REF_NAME_PATTERN = /^[A-Za-z0-9._/-]+$/;
export const SOURCE_FIELDS = new Set(["repo", "ref", "path", "group"]);
export const IGNORED_METADATA = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
export const IGNORED_METADATA_DIRS = new Set(["__MACOSX"]);
export const PUBLIC_GROUPS = Object.freeze(["develop", "docs", "plan", "agent"]);
export const PRIVATE_GROUP = "private";
export const LOCAL_GROUPS = Object.freeze([...PUBLIC_GROUPS, PRIVATE_GROUP]);
export const PRIVATE_PLACEHOLDER = ".gitkeep";

export function isGroupName(name) {
  return typeof name === "string" && NAME_PATTERN.test(name);
}

export function isPublicGroup(name) {
  return PUBLIC_GROUPS.includes(name);
}

export function isSkillName(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= SKILL_NAME_MAX_LENGTH &&
    NAME_PATTERN.test(name)
  );
}

export function assertRelativePath(pathname, label) {
  if (
    typeof pathname !== "string" ||
    !pathname ||
    pathname.startsWith("/") ||
    pathname.includes("\\") ||
    pathname.includes("\0")
  ) {
    throw new Error(`${label} 必须是上游仓库内的相对目录路径：${String(pathname)}`);
  }

  const segments = pathname.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`${label} 必须是上游仓库内的相对目录路径：${pathname}`);
  }
}

function validateSourceEntry(key, entry, errors) {
  const entryErrors = [];
  const fail = (message) => entryErrors.push(`${key}：${message}`);

  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    fail("的配置必须是对象");
    errors.push(...entryErrors);
    return { entryErrors, parsed: null };
  }

  const extraFields = Object.keys(entry).filter((field) => !SOURCE_FIELDS.has(field));
  if (extraFields.length) {
    fail(
      `包含不支持的字段：${extraFields.join(", ")}；仅支持 ${[...SOURCE_FIELDS].join(", ")}`,
    );
  }

  if (!REPO_NAME_PATTERN.test(entry.repo ?? "")) {
    fail('repo 必须是 "owner/repo" 形式');
  }
  if (
    typeof entry.ref !== "string" ||
    !REF_NAME_PATTERN.test(entry.ref) ||
    entry.ref.includes("..") ||
    entry.ref.startsWith("/")
  ) {
    fail("ref 必须是合法的 Git ref");
  }
  try {
    assertRelativePath(entry.path, `${key}.path`);
  } catch (error) {
    fail(error.message.slice(`${key}.path `.length));
  }

  let kind;
  if (Object.hasOwn(entry, "group")) {
    if (typeof entry.group !== "string" || !isGroupName(entry.group)) {
      fail("group 必须是非空的小写分组名（仅小写字母、数字与连字符）");
    } else if (!isPublicGroup(entry.group)) {
      fail(
        `group 仅支持公开分组：${PUBLIC_GROUPS.join("、")}；${entry.group === PRIVATE_GROUP ? "private 仅供本机使用，不得写入 sources.json" : `不支持 ${entry.group}`}`,
      );
    }
    kind = "single";
    if (!isSkillName(key)) {
      fail(
        `skill 名不合法（仅小写字母、数字与连字符，且不超过 ${SKILL_NAME_MAX_LENGTH} 个字符）`,
      );
    }
  } else {
    kind = "bundle";
    if (!isGroupName(key)) {
      fail("整包键名必须是合法的 group 名（仅小写字母、数字与连字符）");
    } else if (LOCAL_GROUPS.includes(key)) {
      fail(`整包键名不得使用保留分组名：${key}`);
    }
  }

  if (entryErrors.length) {
    errors.push(...entryErrors);
    return { entryErrors, parsed: null };
  }

  return {
    entryErrors,
    parsed: {
      key,
      kind,
      repo: entry.repo,
      ref: entry.ref,
      path: entry.path,
      group: kind === "single" ? entry.group : key,
      target:
        kind === "single" ? `skills/${entry.group}/${key}` : `skills/${key}`,
    },
  };
}

/**
 * 校验 sources.json 解析后的对象，返回所有错误和规范化的条目。
 * @returns {{ entries: Array<object>, errors: string[] }}
 */
export function validateSources(data) {
  const errors = [];
  const entries = [];

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      entries,
      errors: ["sources.json 必须是一个以名称为键的对象"],
    };
  }

  for (const [key, entry] of Object.entries(data)) {
    const { parsed } = validateSourceEntry(key, entry, errors);
    if (parsed) {
      entries.push(parsed);
    }
  }

  const bundleKeys = new Set(
    entries.filter((entry) => entry.kind === "bundle").map((entry) => entry.key),
  );
  for (const entry of entries) {
    if (entry.kind === "single" && bundleKeys.has(entry.group)) {
      errors.push(
        `整包 group 不得被单 skill 条目混用：${entry.key}.group = ${entry.group} 已是整包条目`,
      );
    }
  }

  return { entries, errors };
}

/**
 * 读取并校验 sources.json。不抛错，调用方决定如何展示 errors。
 */
export async function readSources(root) {
  let text;
  try {
    text = await readFile(join(root, "sources.json"), "utf8");
  } catch (error) {
    return {
      entries: [],
      errors: [`无法读取 sources.json：${error.message}`],
    };
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return {
      entries: [],
      errors: [`sources.json 不是合法的 JSON：${error.message}`],
    };
  }

  return validateSources(data);
}

/**
 * 读取 sources.json，出错时抛出包含全部错误的异常。
 */
export async function loadSources(root) {
  const { entries, errors } = await readSources(root);
  if (errors.length) {
    throw new Error(`sources.json 校验失败：\n${errors.map((error) => `- ${error}`).join("\n")}`);
  }
  return entries;
}
