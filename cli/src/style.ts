import pc from 'picocolors';

let colorEnabled = false;

export function setColorEnabled(enabled: boolean): void {
  colorEnabled = enabled;
}

export function isColorEnabled(): boolean {
  return colorEnabled;
}

export interface ColorOptions {
  noColor?: boolean;
  env?: NodeJS.ProcessEnv;
  stream?: { isTTY?: boolean };
}

/** Decide whether ANSI color should be used (`NO_COLOR`, `--no-color`, TTY, `TERM=dumb`). */
export function resolveColorEnabled(options: ColorOptions = {}): boolean {
  const env = options.env ?? process.env;
  if (options.noColor) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.TERM === 'dumb') return false;
  return Boolean(options.stream?.isTTY);
}

export function configureColor(options: ColorOptions = {}): boolean {
  colorEnabled = resolveColorEnabled(options);
  return colorEnabled;
}

function wrap(fn: (text: string) => string): (text: string) => string {
  return (text: string) => (colorEnabled ? fn(text) : text);
}

/** Semantic style helpers; every helper is a no-op when color is disabled. */
export const st = {
  bold: wrap(pc.bold),
  dim: wrap(pc.dim),
  italic: wrap(pc.italic),
  underline: wrap(pc.underline),
  inverse: wrap(pc.inverse),
  strikethrough: wrap(pc.strikethrough),
  red: wrap(pc.red),
  green: wrap(pc.green),
  yellow: wrap(pc.yellow),
  blue: wrap(pc.blue),
  magenta: wrap(pc.magenta),
  cyan: wrap(pc.cyan),
  gray: wrap(pc.gray),
  white: wrap(pc.white),
};

/** Palette used by the TUI; each helper respects the current color setting. */
export const theme = {
  accent: (s: string) => st.bold(st.cyan(s)),
  title: (s: string) => st.bold(s),
  muted: (s: string) => st.dim(s),
  cursor: (s: string) => st.cyan(s),
  selected: (s: string) => st.green(s),
  warning: (s: string) => st.yellow(s),
  danger: (s: string) => st.red(s),
  success: (s: string) => st.green(s),
  info: (s: string) => st.cyan(s),
  locked: (s: string) => st.dim(s),
  highlight: (s: string) => st.inverse(s),
};

/** Raw ANSI helpers for full-screen TUI control (independent of color setting). */
export const ansi = {
  altScreenOn: '\u001b[?1049h',
  altScreenOff: '\u001b[?1049l',
  cursorHide: '\u001b[?25l',
  cursorShow: '\u001b[?25h',
  clearScreen: '\u001b[2J',
  clearLine: '\u001b[2K',
  home: '\u001b[H',
  moveTo: (row: number, col: number) => `\u001b[${row};${col}H`,
  eraseDown: '\u001b[J',
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  inverse: '\u001b[7m',
};
