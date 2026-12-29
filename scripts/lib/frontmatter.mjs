// SKILL.md frontmatter 解析与 name 规范化。
// 解析核心复用 cli/src/shared/frontmatter.js，避免 CLI 与脚本维护两套实现。

import { parseFrontmatter as parseSharedFrontmatter } from "../../cli/src/shared/frontmatter.js";

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/;

/**
 * 解析 SKILL.md 的 frontmatter，返回顶层键值；缺失 frontmatter 时抛错。
 */
export function parseFrontmatter(text) {
  const fm = parseSharedFrontmatter(text);
  if (!fm) {
    throw new Error("SKILL.md 缺少 YAML frontmatter");
  }
  return fm.attributes;
}

/**
 * 将 SKILL.md 顶层 `name` 改写为目录名，其余内容（含换行风格）保持不变。
 */
export function rewriteSkillName(text, name) {
  const match = text.match(FRONTMATTER_PATTERN);
  if (!match) {
    throw new Error("SKILL.md 缺少 YAML frontmatter");
  }

  const firstNewline = text.indexOf("\n") + 1;
  const frontmatterEnd = match[0].length - 3;
  const frontmatter = text.slice(firstNewline, frontmatterEnd);
  if (!/^description\s*:/m.test(frontmatter)) {
    throw new Error("SKILL.md frontmatter 缺少 description");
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
        throw new Error("SKILL.md frontmatter 包含多个 name 字段");
      }
      found = true;
      return `name: ${name}${ending}`;
    })
    .join("");

  if (!found) {
    throw new Error("SKILL.md frontmatter 缺少 name");
  }

  return text.slice(0, firstNewline) + updated + text.slice(frontmatterEnd);
}
