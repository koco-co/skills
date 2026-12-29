/**
 * Terminal text utilities: East Asian display width, ANSI-aware measurement and
 * truncation/padding helpers used by the TUI renderer (no right borders).
 */

const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function isZeroWidth(cp: number): boolean {
  return (
    cp === 0 ||
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0x200e ||
    cp === 0x200f ||
    cp === 0xfeff ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  );
}

function isWide(cp: number): boolean {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x303e) ||
      (cp >= 0x3041 && cp <= 0x33ff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0xa000 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f000 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

export function charWidth(codePoint: string): number {
  const cp = codePoint.codePointAt(0) ?? 0;
  if (isZeroWidth(cp)) return 0;
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (isWide(cp)) return 2;
  return 1;
}

/** Display width of a string, ignoring ANSI escapes and zero-width characters. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of stripAnsi(text)) width += charWidth(ch);
  return width;
}

/** Pad on the right to `width` display columns (never truncates). */
export function padRight(text: string, width: number): string {
  const current = displayWidth(text);
  return current >= width ? text : text + ' '.repeat(width - current);
}

/** Pad on the left to `width` display columns (never truncates). */
export function padLeft(text: string, width: number): string {
  const current = displayWidth(text);
  return current >= width ? text : ' '.repeat(width - current) + text;
}

/** Center within `width` display columns (never truncates). */
export function center(text: string, width: number): string {
  const current = displayWidth(text);
  if (current >= width) return text;
  const left = Math.floor((width - current) / 2);
  return ' '.repeat(left) + text + ' '.repeat(width - current - left);
}

/** Truncate plain text to at most `maxWidth` display columns, appending `…`. */
export function truncateText(text: string, maxWidth: number, ellipsis = '…'): string {
  if (maxWidth <= 0) return '';
  if (displayWidth(text) <= maxWidth) return text;
  const ellipsisWidth = displayWidth(ellipsis);
  const budget = Math.max(0, maxWidth - ellipsisWidth);
  let out = '';
  let used = 0;
  for (const ch of text) {
    const w = charWidth(ch);
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return out + ellipsis;
}

/** Truncate an ANSI-styled string to `maxWidth` displayed columns. */
export function truncateAnsi(text: string, maxWidth: number, ellipsis = '…'): string {
  if (maxWidth <= 0) return '';
  if (displayWidth(text) <= maxWidth) return text;
  const ellipsisWidth = displayWidth(ellipsis);
  const budget = Math.max(0, maxWidth - ellipsisWidth);
  let out = '';
  let used = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\u001b') {
      const rest = text.slice(i);
      const match = /^\u001b\[[0-9;?]*[ -/]*[@-~]/.exec(rest);
      if (match) {
        out += match[0];
        i += match[0].length;
        continue;
      }
    }
    const cp = text.codePointAt(i) as number;
    const ch = String.fromCodePoint(cp);
    const w = charWidth(ch);
    if (used + w > budget) break;
    out += ch;
    used += w;
    i += ch.length;
  }
  return `${out}\u001b[0m${ellipsis}`;
}

/** Hard-wrap plain text into lines no wider than `width` display columns. */
export function wrapText(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let line = '';
    let used = 0;
    for (const ch of paragraph) {
      const w = charWidth(ch);
      if (used + w > width && line !== '') {
        lines.push(line);
        line = '';
        used = 0;
      }
      line += ch;
      used += w;
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Word-aware display-width wrapper for prose containing English and/or CJK text.
 * Prefers breaking on whitespace for Latin words while allowing CJK/wide characters
 * to wrap cleanly at column boundaries.
 */
export function wrapDisplayText(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const lines: string[] = [];
  for (const rawParagraph of text.split('\n')) {
    const paragraph = rawParagraph.trim();
    if (paragraph === '') {
      lines.push('');
      continue;
    }
    let line = '';
    let used = 0;
    const chars = [...paragraph];
    let i = 0;
    while (i < chars.length) {
      const ch = chars[i] as string;
      // Collect contiguous ASCII/Latin non-space run as a word token so English words don't split mid-word.
      if (ch !== ' ' && charWidth(ch) === 1 && !/\s/.test(ch)) {
        let j = i;
        let word = '';
        let wordW = 0;
        while (j < chars.length) {
          const c = chars[j] as string;
          if (c === ' ' || /\s/.test(c) || charWidth(c) !== 1) break;
          word += c;
          wordW += 1;
          j += 1;
        }
        if (used > 0 && used + wordW > width) {
          lines.push(line.trimEnd());
          line = '';
          used = 0;
        }
        if (wordW <= width) {
          line += word;
          used += wordW;
        } else {
          // Single token wider than `width`: hard-break it.
          for (const c of word) {
            if (used + 1 > width && line !== '') {
              lines.push(line);
              line = '';
              used = 0;
            }
            line += c;
            used += 1;
          }
        }
        i = j;
        continue;
      }
      const w = charWidth(ch);
      if (ch === ' ' && used === 0) {
        i += 1;
        continue;
      }
      if (used + w > width && line !== '') {
        lines.push(line.trimEnd());
        line = '';
        used = 0;
        if (ch === ' ') {
          i += 1;
          continue;
        }
      }
      line += ch;
      used += w;
      i += 1;
    }
    if (line.trimEnd() !== '') lines.push(line.trimEnd());
  }
  return lines.length > 0 ? lines : [''];
}

/** Compute a prompt-friendly ellipsis for command examples and paths. */
export function shortHash(hash: string, length = 12): string {
  return hash.length > length ? hash.slice(0, length) : hash;
}
