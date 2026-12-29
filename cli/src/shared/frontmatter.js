/**
 * Minimal, dependency-free YAML frontmatter reader shared by both the CLI and
 * repository scripts.
 *
 * Intentionally understands only the subset used by SKILL.md files
 * (top-level scalar keys, block scalars, quoted strings, inline/block lists),
 * and never throws on unexpected nested metadata.
 */

/** @typedef {string | string[]} FrontmatterValue */
/** @typedef {{ attributes: Record<string, FrontmatterValue>, name?: string, description?: string }} Frontmatter */

/** @param {string} raw */
function stripQuotes(raw) {
  const value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value
      .slice(1, -1)
      .replace(/\\(["\\/])/g, '$1')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t');
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

/** @param {string} inner */
function splitInlineList(inner) {
  const parts = [];
  let current = '';
  /** @type {'"' | "'" | null} */
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') parts.push(current.trim());
  return parts;
}

/**
 * Parse SKILL.md YAML frontmatter.
 * Returns null when frontmatter is missing or unterminated.
 * @param {string} content
 * @returns {Frontmatter | null}
 */
export function parseFrontmatter(content) {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) return null;
  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[i] ?? '')) {
      end = i;
      break;
    }
  }
  if (end === -1) return null;

  const fmLines = lines.slice(1, end);
  /** @type {Record<string, FrontmatterValue>} */
  const attributes = {};
  /** @param {string} line */
  const indentOf = (line) => /^[ \t]*/.exec(line)?.[0].length ?? 0;
  let i = 0;

  while (i < fmLines.length) {
    const line = fmLines[i];
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) {
      i++;
      continue;
    }
    if (indentOf(line) > 0) {
      i++;
      continue;
    }
    const match = /^([A-Za-z0-9_.-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!match) {
      i++;
      continue;
    }
    const key = match[1];
    const rest = match[2].trim();
    i++;

    if (
      rest === '|' ||
      rest === '>' ||
      rest === '|-' ||
      rest === '>-' ||
      rest === '|+' ||
      rest === '>+'
    ) {
      const folded = rest.startsWith('>');
      const collected = [];
      /** @type {number | null} */
      let blockIndent = null;
      while (i < fmLines.length) {
        const next = fmLines[i];
        if (/^\s*$/.test(next)) {
          collected.push('');
          i++;
          continue;
        }
        const indent = indentOf(next);
        if (indent === 0) break;
        if (blockIndent === null) blockIndent = indent;
        collected.push(next.slice(Math.min(indent, blockIndent)));
        i++;
      }
      while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
      attributes[key] = folded
        ? collected.join(' ').replace(/\s+/g, ' ').trim()
        : collected.join('\n');
      continue;
    }

    if (rest === '') {
      const items = [];
      let isList = false;
      while (i < fmLines.length) {
        const next = fmLines[i];
        if (/^\s*$/.test(next)) {
          i++;
          continue;
        }
        if (indentOf(next) === 0) break;
        const trimmed = next.trim();
        const item = /^-\s+(.*)$/.exec(trimmed);
        if (item) {
          isList = true;
          items.push(stripQuotes(item[1]));
        }
        i++;
      }
      if (isList) attributes[key] = items;
      continue;
    }

    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      attributes[key] = inner === '' ? [] : splitInlineList(inner).map(stripQuotes);
      continue;
    }

    attributes[key] = stripQuotes(rest);
  }

  /** @type {Frontmatter} */
  const fm = { attributes };
  const name = attributes.name;
  if (typeof name === 'string' && name.trim() !== '') fm.name = name.trim();
  const description = attributes.description;
  if (typeof description === 'string' && description.trim() !== '') {
    fm.description = description.trim();
  }
  return fm;
}

/**
 * Returns the frontmatter `name`, or null when the file has no parseable name.
 * @param {string} content
 * @returns {string | null}
 */
export function parseSkillName(content) {
  const fm = parseFrontmatter(content);
  return fm?.name ?? null;
}
