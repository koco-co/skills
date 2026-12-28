/**
 * Terminal display width helpers: CJK / emoji count as two cells, combining marks as zero.
 * Used by TUI layout (column alignment, truncation) and CLI tables.
 */

function isCombining(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) ||
    (cp >= 0x0610 && cp <= 0x061a) ||
    (cp >= 0x064b && cp <= 0x065f) ||
    (cp >= 0x0670 && cp <= 0x0670) ||
    (cp >= 0x06d6 && cp <= 0x06ed) ||
    (cp >= 0x0711 && cp <= 0x0711) ||
    (cp >= 0x0900 && cp <= 0x0903) ||
    (cp >= 0x093a && cp <= 0x094f) ||
    (cp >= 0x0951 && cp <= 0x0957) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0xfeff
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
      (cp >= 0xa960 && cp <= 0xa97f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1b000 && cp <= 0x1b2ff) ||
      (cp >= 0x1f004 && cp <= 0x1f004) ||
      (cp >= 0x1f0cf && cp <= 0x1f0cf) ||
      (cp >= 0x1f18e && cp <= 0x1f18e) ||
      (cp >= 0x1f191 && cp <= 0x1f19a) ||
      (cp >= 0x1f200 && cp <= 0x1f251) ||
      (cp >= 0x1f300 && cp <= 0x1f64f) ||
      (cp >= 0x1f680 && cp <= 0x1f6ff) ||
      (cp >= 0x1f900 && cp <= 0x1f9ff) ||
      (cp >= 0x1fa70 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

export function codePointWidth(cp: number): number {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (isCombining(cp)) return 0;
  if (isWide(cp)) return 2;
  return 1;
}

export function charWidth(char: string): number {
  const cp = char.codePointAt(0);
  return cp === undefined ? 0 : codePointWidth(cp);
}

/** Display width of a string (assumes no ANSI escapes). */
export function strWidth(text: string): number {
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width;
}

/** Truncate to a maximum display width, appending an ellipsis when truncated. */
export function truncateToWidth(text: string, maxWidth: number, ellipsis = '…'): string {
  if (maxWidth <= 0) return '';
  if (strWidth(text) <= maxWidth) return text;
  const ellipsisWidth = strWidth(ellipsis);
  if (ellipsisWidth > maxWidth) {
    return truncateToWidth(text, maxWidth, '');
  }
  const budget = maxWidth - ellipsisWidth;
  let out = '';
  let width = 0;
  for (const char of text) {
    const w = charWidth(char);
    if (width + w > budget) break;
    out += char;
    width += w;
  }
  return out + ellipsis;
}

export function padEndWidth(text: string, width: number): string {
  const current = strWidth(text);
  return current >= width ? text : text + ' '.repeat(width - current);
}

export function padStartWidth(text: string, width: number): string {
  const current = strWidth(text);
  return current >= width ? text : ' '.repeat(width - current) + text;
}

const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

/** Display width ignoring ANSI escapes. */
export function visibleWidth(text: string): number {
  return strWidth(stripAnsi(text));
}

export function truncateVisible(text: string, maxWidth: number, ellipsis = '…'): string {
  if (visibleWidth(text) <= maxWidth) return text;
  // Truncate the plain text and keep it simple: colored spans are not preserved across truncation.
  return truncateToWidth(stripAnsi(text), maxWidth, ellipsis);
}
