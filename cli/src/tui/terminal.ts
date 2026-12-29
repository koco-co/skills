/**
 * Thin terminal I/O layer for the TUI: raw mode, alternate screen, cursor
 * hiding, key decoding, resize handling and guaranteed restoration. Works with
 * any ANSI-capable terminal (Terminal.app, iTerm2, Windows Terminal, modern
 * PowerShell, xterm); no native dependencies are used.
 */

import { registerTerminalRestore } from '../interrupt.js';
import { ansi } from '../style.js';
import { KeyDecoder, type KeyEvent } from './keys.js';

export interface TerminalOptions {
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  /** Optional hook used by tests; defaults to the process-wide interrupt registry. */
  registerRestore?: (hook: () => void) => () => void;
}

const ESCAPE_DELAY_MS = 30;

export class NodeTerminal {
  private readonly stdin: NodeJS.ReadStream;
  private readonly stdout: NodeJS.WriteStream;
  private readonly registerRestore: (hook: () => void) => () => void;
  private readonly decoder = new KeyDecoder();
  private unregisterRestore: (() => void) | null = null;
  private entered = false;
  private restored = false;
  private drawScheduled = false;
  private pendingEscape: NodeJS.Timeout | null = null;
  private pendingEscapePrefix = false;
  private readonly keyListeners = new Set<(key: KeyEvent) => void>();
  private readonly resizeListeners = new Set<(columns: number, rows: number) => void>();
  private readonly endListeners = new Set<() => void>();

  private readonly onData = (chunk: string | Buffer): void => {
    let data = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (this.pendingEscape) {
      clearTimeout(this.pendingEscape);
      this.pendingEscape = null;
      if (this.pendingEscapePrefix) {
        data = `\u001b${data}`;
        this.pendingEscapePrefix = false;
      }
    } else if (data === '\u001b') {
      // A lone ESC may be the first byte of a split CSI sequence; wait briefly
      // before treating it as the Escape key.
      this.pendingEscapePrefix = true;
      this.pendingEscape = setTimeout(() => {
        this.pendingEscape = null;
        if (!this.pendingEscapePrefix) return;
        this.pendingEscapePrefix = false;
        this.dispatchKeys(this.decoder.feed('\u001b'));
      }, ESCAPE_DELAY_MS);
      this.pendingEscape.unref?.();
      return;
    }
    this.dispatchKeys(this.decoder.feed(data));
  };

  private readonly onResize = (): void => {
    this.emitResize();
  };

  private readonly onStdinEnd = (): void => {
    for (const listener of [...this.endListeners]) listener();
  };

  constructor(options: TerminalOptions) {
    this.stdin = options.stdin;
    this.stdout = options.stdout;
    this.registerRestore = options.registerRestore ?? registerTerminalRestore;
  }

  get columns(): number {
    return Math.max(20, this.stdout.columns ?? 80);
  }

  get rows(): number {
    return Math.max(6, this.stdout.rows ?? 24);
  }

  get isTTY(): boolean {
    return Boolean(this.stdin.isTTY && this.stdout.isTTY);
  }

  enter(): void {
    if (this.entered) return;
    this.entered = true;
    this.restored = false;
    this.unregisterRestore = this.registerRestore(() => this.restore());
    try {
      if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') this.stdin.setRawMode(true);
      this.stdin.resume();
      this.stdin.setEncoding?.('utf8');
    } catch {
      // Raw mode may be unavailable when stdout is redirected; still render.
    }
    this.stdin.on('data', this.onData);
    this.stdin.on('end', this.onStdinEnd);
    this.stdout.on('resize', this.onResize);
    this.writeRaw(`${ansi.altScreenOn}${ansi.cursorHide}${ansi.clearScreen}${ansi.home}`);
  }

  restore(): void {
    if (this.restored || !this.entered) return;
    this.restored = true;
    if (this.pendingEscape) {
      clearTimeout(this.pendingEscape);
      this.pendingEscape = null;
      this.pendingEscapePrefix = false;
    }
    try {
      this.stdin.off('data', this.onData);
      this.stdin.off('end', this.onStdinEnd);
      this.stdout.off('resize', this.onResize);
    } catch {
      // ignore listener cleanup failures
    }
    try {
      this.writeRaw(`${ansi.reset}${ansi.cursorShow}${ansi.altScreenOff}`);
    } catch {
      // stdout may already be closed
    }
    try {
      if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') this.stdin.setRawMode(false);
      this.stdin.pause();
      this.stdin.setEncoding?.('utf8');
    } catch {
      // ignore raw-mode restore failures
    }
    try {
      this.unregisterRestore?.();
    } catch {
      // ignore
    }
    this.unregisterRestore = null;
    this.decoder.reset();
  }

  isRestored(): boolean {
    return this.restored;
  }

  /** Render a frame. Each line is positioned absolutely to avoid scroll/wrap issues. */
  draw(lines: readonly string[]): void {
    if (this.restored) return;
    const rows = this.rows;
    let out = ansi.home;
    const count = Math.min(lines.length, rows);
    for (let i = 0; i < count; i += 1) {
      // Clear the row BEFORE writing its new content. `clearLine` is ESC[2K,
      // which erases the entire row; placing it after the text would wipe the
      // frame we just rendered and leave a blank screen in a real terminal.
      out += `${ansi.moveTo(i + 1, 1)}${ansi.clearLine}${lines[i] ?? ''}`;
    }
    out += `${ansi.moveTo(count + 1, 1)}${ansi.eraseDown}`;
    this.writeRaw(out);
  }

  /** Schedule a redraw on the next tick, coalescing bursts (e.g. resize + key). */
  scheduleDraw(render: () => void): void {
    if (this.drawScheduled) return;
    this.drawScheduled = true;
    setImmediate(() => {
      this.drawScheduled = false;
      if (!this.restored) render();
    });
  }

  onKey(listener: (key: KeyEvent) => void): () => void {
    this.keyListeners.add(listener);
    return () => this.keyListeners.delete(listener);
  }

  onResizeEvent(listener: (columns: number, rows: number) => void): () => void {
    this.resizeListeners.add(listener);
    return () => this.resizeListeners.delete(listener);
  }

  onEnd(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  private dispatchKeys(events: readonly KeyEvent[]): void {
    for (const event of events) {
      for (const listener of [...this.keyListeners]) {
        if (this.restored) return;
        try {
          listener(event);
        } catch {
          // Listener errors must not corrupt terminal state.
        }
      }
    }
  }

  private emitResize(): void {
    const columns = this.columns;
    const rows = this.rows;
    for (const listener of [...this.resizeListeners]) {
      try {
        listener(columns, rows);
      } catch {
        // ignore
      }
    }
  }

  private writeRaw(text: string): void {
    try {
      this.stdout.write(text);
    } catch {
      // Stream may be closed during shutdown; nothing else to do.
    }
  }
}
