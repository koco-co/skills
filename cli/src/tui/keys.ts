/**
 * Incremental decoder for raw terminal input in raw mode. Handles plain keys,
 * control keys and the CSI/SS3 escape sequences used by common terminals
 * (Terminal.app, iTerm2, Windows Terminal, PowerShell, xterm).
 */

export type KeyName =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'pageup'
  | 'pagedown'
  | 'home'
  | 'end'
  | 'enter'
  | 'escape'
  | 'space'
  | 'tab'
  | 'backspace'
  | 'delete'
  | 'ctrl-c'
  | 'ctrl-u'
  | 'char'
  | 'unknown';

export interface KeyEvent {
  name: KeyName;
  /** Printable character for `char` / `space` events. */
  ch?: string;
  raw: string;
}

const CSI_FINAL = /[@-~]/;

function emitChar(ch: string, raw: string): KeyEvent {
  if (ch === ' ') return { name: 'space', ch: ' ', raw };
  return { name: 'char', ch, raw };
}

function decodeCsi(sequence: string): KeyEvent {
  const body = sequence.slice(2); // strip ESC [
  const final = body.slice(-1);
  const params = body.slice(0, -1);
  switch (final) {
    case 'A':
      return { name: 'up', raw: sequence };
    case 'B':
      return { name: 'down', raw: sequence };
    case 'C':
      return { name: 'right', raw: sequence };
    case 'D':
      return { name: 'left', raw: sequence };
    case 'H':
      return { name: 'home', raw: sequence };
    case 'F':
      return { name: 'end', raw: sequence };
    case 'Z':
      return { name: 'tab', raw: sequence };
    case '~': {
      switch (params) {
        case '1':
        case '7':
          return { name: 'home', raw: sequence };
        case '4':
        case '8':
          return { name: 'end', raw: sequence };
        case '5':
          return { name: 'pageup', raw: sequence };
        case '6':
          return { name: 'pagedown', raw: sequence };
        case '3':
          return { name: 'delete', raw: sequence };
        default:
          return { name: 'unknown', raw: sequence };
      }
    }
    default:
      return { name: 'unknown', raw: sequence };
  }
}

export class KeyDecoder {
  private buffer = '';

  /** Feed a raw stdin chunk; returns all complete key events parsed so far. */
  feed(chunk: string): KeyEvent[] {
    this.buffer += chunk;
    const events: KeyEvent[] = [];
    while (this.buffer.length > 0) {
      const ch = this.buffer[0] as string;

      if (ch === '\u001b') {
        if (this.buffer.length === 1) {
          // Lone ESC: treat as Escape immediately (do not wait for more input).
          events.push({ name: 'escape', raw: '\u001b' });
          this.buffer = '';
          break;
        }
        const second = this.buffer[1];
        if (second === '[') {
          // CSI sequence: ESC [ params... final
          let end = -1;
          for (let i = 2; i < this.buffer.length; i += 1) {
            const c = this.buffer[i] as string;
            if (CSI_FINAL.test(c)) {
              end = i;
              break;
            }
          }
          if (end === -1) {
            // Incomplete sequence: wait for the rest of the chunk.
            break;
          }
          const sequence = this.buffer.slice(0, end + 1);
          this.buffer = this.buffer.slice(end + 1);
          events.push(decodeCsi(sequence));
          continue;
        }
        if (second === 'O') {
          if (this.buffer.length < 3) break; // incomplete SS3
          const sequence = this.buffer.slice(0, 3);
          this.buffer = this.buffer.slice(3);
          const final = sequence[2];
          const map: Record<string, KeyName> = {
            A: 'up',
            B: 'down',
            C: 'right',
            D: 'left',
            H: 'home',
            F: 'end',
          };
          events.push({ name: map[final ?? ''] ?? 'unknown', raw: sequence });
          continue;
        }
        // Alt/Meta + key or unknown escape: emit Escape and continue with the rest.
        events.push({ name: 'escape', raw: '\u001b' });
        this.buffer = this.buffer.slice(1);
        continue;
      }

      if (ch === '\r' || ch === '\n') {
        events.push({ name: 'enter', raw: ch });
        this.buffer = this.buffer.slice(1);
        continue;
      }
      if (ch === '\t') {
        events.push({ name: 'tab', raw: ch });
        this.buffer = this.buffer.slice(1);
        continue;
      }
      if (ch === '\u007f' || ch === '\b') {
        events.push({ name: 'backspace', raw: ch });
        this.buffer = this.buffer.slice(1);
        continue;
      }
      if (ch === '\u0003') {
        events.push({ name: 'ctrl-c', raw: ch });
        this.buffer = this.buffer.slice(1);
        continue;
      }
      if (ch === '\u0015') {
        events.push({ name: 'ctrl-u', raw: ch });
        this.buffer = this.buffer.slice(1);
        continue;
      }
      if (ch === ' ') {
        events.push(emitChar(' ', ' '));
        this.buffer = this.buffer.slice(1);
        continue;
      }
      const code = ch.codePointAt(0) ?? 0;
      if (code < 0x20) {
        // Other control characters: ignore.
        this.buffer = this.buffer.slice(1);
        continue;
      }
      // Consume a full code point (handles astral characters such as emoji).
      const cp = String.fromCodePoint(code);
      events.push(emitChar(cp, cp));
      this.buffer = this.buffer.slice(cp.length);
    }
    return events;
  }

  /** True when a buffered partial escape sequence is waiting for more bytes. */
  hasPending(): boolean {
    return this.buffer.length > 0;
  }

  reset(): void {
    this.buffer = '';
  }
}
