// Minimal ANSI screen emulator for TUI rendering tests.
//
// Raw PTY logs contain the text even when it is immediately erased on screen,
// so substring checks on the log cannot prove that a user actually sees the
// menu. This helper applies the subset of terminal controls used by the TUI
// (cursor positioning, erasing, alternate screen) to an in-memory grid and
// returns what would be visible in a real terminal.

const CSI_PATTERN = /^\x1b\[([0-9;?]*)([ -/]*)([@-~])/;

function blankGrid(cols, rows) {
  return Array.from({ length: rows }, () => Array(cols).fill(' '));
}

function gridText(grid) {
  return grid
    .map((row) => row.join('').replace(/\s+$/, ''))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

function createParser(cols, rows) {
  let grid = blankGrid(cols, rows);
  let row = 0;
  let col = 0;
  let inAlt = false;
  const screens = [];

  const eraseRow = (targetRow, from, to) => {
    if (targetRow < 0 || targetRow >= rows) return;
    for (let c = Math.max(0, from); c <= Math.min(cols - 1, to); c += 1) {
      grid[targetRow][c] = ' ';
    }
  };

  const handleCsi = (params, final) => {
    const privateMode = params.startsWith('?');
    const body = privateMode ? params.slice(1) : params;
    const nums = body === '' ? [] : body.split(';').map((part) => (part === '' ? 0 : Number(part)));
    const first = nums[0] ?? 0;

    if (privateMode) {
      if (final === 'h' && body === '1049') {
        inAlt = true;
        grid = blankGrid(cols, rows);
        row = 0;
        col = 0;
      } else if (final === 'l' && body === '1049') {
        if (inAlt) screens.push(gridText(grid));
        inAlt = false;
        grid = blankGrid(cols, rows);
        row = 0;
        col = 0;
      }
      return;
    }

    switch (final) {
      case 'H':
      case 'f':
        row = Math.max(0, (nums[0] || 1) - 1);
        col = Math.max(0, (nums[1] || 1) - 1);
        break;
      case 'A':
        row = Math.max(0, row - (first || 1));
        break;
      case 'B':
        row = Math.min(rows - 1, row + (first || 1));
        break;
      case 'C':
        col = Math.min(cols - 1, col + (first || 1));
        break;
      case 'D':
        col = Math.max(0, col - (first || 1));
        break;
      case 'J':
        if (first === 2 || first === 3) {
          grid = blankGrid(cols, rows);
        } else if (first === 0) {
          eraseRow(row, col, cols - 1);
          for (let r = row + 1; r < rows; r += 1) eraseRow(r, 0, cols - 1);
        }
        break;
      case 'K':
        if (first === 2) eraseRow(row, 0, cols - 1);
        else if (first === 0) eraseRow(row, col, cols - 1);
        else if (first === 1) eraseRow(row, 0, col);
        break;
      default:
        break;
    }
  };

  const feed = (raw) => {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\x1b') {
        const match = CSI_PATTERN.exec(text.slice(i));
        if (match) {
          handleCsi(match[1], match[3]);
          i += match[0].length;
          continue;
        }
        if (text[i + 1] === ']') {
          const bell = text.indexOf('\x07', i + 2);
          const st = text.indexOf('\x1b\\', i + 2);
          if (bell === -1 && st === -1) break;
          i = bell !== -1 && (st === -1 || bell < st) ? bell + 1 : st + 2;
          continue;
        }
        i += 2;
        continue;
      }
      if (ch === '\r') {
        col = 0;
      } else if (ch === '\n') {
        row = Math.min(rows - 1, row + 1);
      } else if (ch === '\b') {
        col = Math.max(0, col - 1);
      } else if (ch === '\t') {
        col = Math.min(cols - 1, (Math.floor(col / 8) + 1) * 8);
      } else if (ch >= ' ') {
        if (row >= 0 && row < rows && col >= 0 && col < cols) {
          grid[row][col] = ch;
        }
        col += 1;
      }
      i += 1;
    }
  };

  return {
    feed,
    snapshot: () => gridText(grid),
    screens,
    isInAlt: () => inAlt,
  };
}

/** Render raw terminal output from a fresh blank screen. */
export function renderScreen(raw, { cols = 80, rows = 24 } = {}) {
  const parser = createParser(cols, rows);
  parser.feed(raw);
  return parser.snapshot();
}

/** Return one visible snapshot per alternate-screen session in raw output. */
export function renderAltScreens(raw, { cols = 80, rows = 24 } = {}) {
  const parser = createParser(cols, rows);
  parser.feed(raw);
  if (parser.isInAlt()) parser.screens.push(parser.snapshot());
  return parser.screens;
}
