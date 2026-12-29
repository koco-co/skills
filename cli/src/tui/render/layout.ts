import { displayPath, resolveLocationDir } from '../../agents.js';
import { MENU_ITEMS } from '../../help.js';
import { scopeLabel } from '../../output.js';
import { theme } from '../../style.js';
import type { AgentId, LocationKind, Plan, Scope } from '../../types.js';
import { envForScope, type MainMenuAction, type TuiContext, type TuiState } from '../state.js';
import { displayWidth, padRight, truncateAnsi, truncateText, wrapDisplayText, wrapText } from '../text.js';

export const INDENT = '  ';
export const MAX_SKILL_DESC_WIDTH = 52;

export const MENU_ACTION_BY_ID: Record<(typeof MENU_ITEMS)[number]['id'], MainMenuAction> = {
  install: 'install',
  uninstall: 'uninstall',
  update: 'update',
  installed: 'list',
  help: 'help',
  version: 'version',
  exit: 'quit',
};

export const AGENT_NOTES: Record<AgentId, string> = {
  universal: '.agents/skills  required',
  claude: '.claude/skills  optional',
  codex: 'reads .agents   no extra write',
  cursor: 'reads .agents   no extra write',
  gemini: 'reads .agents   no extra write',
  opencode: 'reads .agents   no extra write',
};

export function shortLocationLabel(kind: LocationKind): string {
  switch (kind) {
    case 'agents':
      return '.agents';
    case 'claude':
      return '.claude';
    case 'cursor':
      return '.cursor';
    case 'gemini':
      return '.gemini';
    case 'opencode':
      return '.opencode';
  }
}


export function measured(ctx: TuiContext): { width: number; rows: number } {
  return {
    width: Math.max(20, Math.floor(ctx.columns)),
    rows: Math.max(6, Math.floor(ctx.rows)),
  };
}

export function hr(width: number, ruleWidth?: number): string {
  const target = ruleWidth ?? 64;
  return theme.muted(`${INDENT}${'─'.repeat(Math.max(8, Math.min(width - 4, target)))}`);
}

export function titleLine(text: string, width: number): string {
  return theme.accent(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

export function metaLine(text: string, width: number): string {
  return theme.muted(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

export function headerBlock(title: string, meta: string[], width: number, ruleWidth?: number): string[] {
  return [titleLine(title, width), ...meta.map((line) => metaLine(line, width)), hr(width, ruleWidth)];
}

export function detailDrawerLines(options: {
  title: string;
  description: string;
  extraLines?: string[];
  width: number;
  rows: number;
  ruleWidth: number;
}): string[] {
  const { title, description, extraLines = [], width, rows, ruleWidth } = options;
  const contentW = Math.max(16, Math.min(width - 4, Math.max(ruleWidth, 64)));
  const maxDescLines = Math.max(2, Math.min(12, Math.floor(rows * 0.4)));
  const collapsed = description.replace(/\s+/g, ' ').trim() || '(No description)';
  const wrapped = wrapDisplayText(collapsed, contentW);
  let visible = wrapped;
  if (wrapped.length > maxDescLines) {
    visible = wrapped.slice(0, maxDescLines);
    const last = visible[visible.length - 1] ?? '';
    visible[visible.length - 1] =
      displayWidth(last) + 1 <= contentW ? `${last}…` : truncateText(last, contentW);
  }
  return [
    hr(width, ruleWidth),
    title,
    ...visible.map((line) => `${INDENT}${theme.muted(line)}`),
    ...extraLines,
  ];
}

export function windowStart(total: number, cursor: number, capacity: number): number {
  if (total <= capacity) return 0;
  let start = Math.max(0, Math.min(cursor - Math.floor(capacity / 2), total - capacity));
  if (cursor < start) start = cursor;
  if (cursor >= start + capacity) start = cursor - capacity + 1;
  return Math.max(0, Math.min(start, total - capacity));
}

export function footerLine(parts: readonly string[], width: number, range: string | null): string {
  const all = range ? [range, ...parts] : [...parts];
  let chosen = all;
  while (chosen.length > 1 && displayWidth(chosen.join('  ')) > width - 2) {
    chosen = chosen.slice(0, -1);
  }
  return theme.muted(`${INDENT}${truncateText(chosen.join('  '), Math.max(1, width - 2))}`);
}

export interface Layout {
  header: string[];
  top?: string[];
  items: string[];
  /** Item-selection cursor (window follows cursor; caller highlights rows). */
  cursor?: number;
  /** Scroll-offset semantics: cursor is the top line offset. */
  offset?: number;
  bottom?: string[];
  footerParts: string[];
  /**
   * Optional 1-based ordinal per item whose scroll range should be counted in that ordinal space.
   * Rows mapped to null (such as group headers) are rendered but excluded from the range label and total.
   */
  rangeIndex?: Array<number | null>;
}

export function renderLayout(layout: Layout, ctx: TuiContext): string[] {
  const { width, rows } = measured(ctx);
  const top = layout.top ?? [];
  const bottom = layout.bottom ?? [];
  const fixed = layout.header.length + top.length + bottom.length + 1;
  const capacity = Math.max(1, rows - fixed);
  const total = layout.items.length;
  let start = 0;
  let range: string | null = null;
  if (total > capacity) {
    if (layout.offset !== undefined) {
      start = Math.max(0, Math.min(layout.offset, total - capacity));
    } else {
      start = windowStart(total, layout.cursor ?? 0, capacity);
    }
    if (layout.rangeIndex) {
      const totalCounted = layout.rangeIndex.filter((n) => typeof n === 'number').length;
      const visibleOrdinals = layout.rangeIndex
        .slice(start, start + Math.min(capacity, total - start))
        .filter((n): n is number => typeof n === 'number');
      if (visibleOrdinals.length > 0) {
        range = `${visibleOrdinals[0]}-${visibleOrdinals[visibleOrdinals.length - 1]} / ${totalCounted}`;
      }
    } else {
      range = `${start + 1}-${start + Math.min(capacity, total - start)} / ${total}`;
    }
  }
  const visible = layout.items.slice(start, start + capacity);
  const lines = [
    ...layout.header,
    ...top,
    ...visible,
    ...bottom,
    footerLine(layout.footerParts, width, range),
  ];
  return lines.slice(0, rows).map((line) => truncateAnsi(line, width));
}

export function filterLine(filterText: string, active: boolean, width: number): string {
  if (active) {
    return theme.accent(`${INDENT}Filter: ${truncateText(filterText, Math.max(1, width - 16))}▌`);
  }
  return theme.muted(`${INDENT}Filter: ${truncateText(filterText, Math.max(1, width - 24))} (Esc to clear)`);
}

export const FILTER_FOOTER = ['Type to filter', 'Backspace delete', 'Enter done', 'Esc clear'];

export type StyleName = 'success' | 'info' | 'warning' | 'danger' | 'muted' | 'accent' | 'title';

export function styled(text: string, style: StyleName, colorEnabled: boolean): string {
  if (!colorEnabled) return text;
  return theme[style](text);
}

export function isSingleFlowEntry(state: TuiState, ctx: TuiContext): boolean {
  return Boolean(ctx.singleFlow && ctx.entryKind === state.kind);
}


export function scopeMeta(scope: Scope, ctx: TuiContext): string {
  const env = envForScope(ctx, scope);
  if (scope === 'global') return `Scope: global · root: ~ (${env.home})`;
  return `Scope: project · root: ${env.cwd}`;
}

export function dirsMeta(plan: Plan, ctx: TuiContext): string {
  const env = envForScope(ctx, plan.scope);
  const dirs = plan.locations.map((kind) => displayPath(resolveLocationDir(kind, env), env));
  return `Targets: ${dirs.length > 0 ? dirs.join(', ') : '-'}`;
}
