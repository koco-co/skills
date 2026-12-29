// SKILL.md frontmatter 的最小解析与 name 规范化。
// 只读取顶层键，够同步脚本与快照生成使用；CLI 运行时的 frontmatter 解析在 cli/ 内独立实现。

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/;
const TOP_LEVEL_KEY_PATTERN = /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/;

function parseScalar(raw) {
  if (raw === "") {
    return "";
  }
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1).replace(/''/g, "'");
  }
  return raw;
}

/**
 * 解析 SKILL.md 的 frontmatter，返回顶层键值。
 * 支持单行标量、单双引号与简单的 `|` / `>` 块标量。
 */
export function parseFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/, "");
  const match = normalized.match(FRONTMATTER_PATTERN);
  if (!match) {
    throw new Error("SKILL.md 缺少 YAML frontmatter");
  }

  const lines = match[1].split(/\r?\n/);
  const data = {};
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const keyMatch = line.match(TOP_LEVEL_KEY_PATTERN);
    if (!keyMatch) {
      index += 1;
      continue;
    }

    const key = keyMatch[1];
    const raw = (keyMatch[2] ?? "").trim();
    if (/^[|>][+-]?$/.test(raw)) {
      const style = raw[0];
      const block = [];
      index += 1;
      while (
        index < lines.length &&
        (lines[index].startsWith(" ") ||
          lines[index].startsWith("\t") ||
          lines[index].trim() === "")
      ) {
        block.push(lines[index].replace(/^[ \t]+/, ""));
        index += 1;
      }
      while (block.length && block[block.length - 1] === "") {
        block.pop();
      }
      data[key] = style === ">" ? block.join(" ").trim() : block.join("\n");
      continue;
    }

    data[key] = parseScalar(raw);
    index += 1;
  }

  return data;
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
