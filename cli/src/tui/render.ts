/**
 * Pure screen rendering for the TUI. Every function here returns an array of
 * styled lines no wider than the terminal; the app only handles terminal I/O.
 */

import {
  AGENT_MAP,
  displayPath,
  isAgentDetected,
  locationImpact,
  resolveLocationDir,
  xdgConfigHomeOf,
} from '../agents.js';
import { summarizeResults } from '../executor.js';
import { BANNER_LINES, MENU_ITEMS, rootHelp } from '../help.js';
import { formatErrorLine, scopeLabel } from '../output.js';
import { summarizePlan } from '../plan.js';
import { diffSummaryText, invalidReasonText } from '../status.js';
import { theme } from '../style.js';
import type { ExecutionReport } from '../executor.js';
import type {
  AgentId,
  ErrorInfo,
  ListRow,
  LocationKind,
  Plan,
  PlanItem,
  Scope,
} from '../types.js';
import {
  LOCATION_LABELS,
  MAIN_MENU_ACTIONS,
  SCOPE_LABELS,
  conflictOptionsFor,
  envForScope,
  isAgentChecked,
  isAgentLocked,
  isSkillCompatible,
  platformTag,
  uninstallChoices,
  uninstallConflictOptions,
  uninstallLocationKinds,
  visibleAgents,
  visibleInstallSkillRows,
  visibleListEntries,
  visibleListRows,
  visibleUninstallChoices,
  visibleUpdateChoices,
  updateChoices,
  type ListEntry,
  type MainMenuAction,
  type ProgressEntry,
  type TuiContext,
  type TuiState,
} from './state.js';
import { displayWidth, padRight, truncateAnsi, truncateText, wrapDisplayText, wrapText } from './text.js';

const INDENT = '  ';
const MAX_SKILL_DESC_WIDTH = 52;

const MENU_ACTION_BY_ID: Record<(typeof MENU_ITEMS)[number]['id'], MainMenuAction> = {
  install: 'install',
  uninstall: 'uninstall',
  update: 'update',
  installed: 'list',
  help: 'help',
  version: 'version',
  exit: 'quit',
};

const AGENT_NOTES: Record<AgentId, string> = {
  universal: '.agents/skills  required',
  claude: '.claude/skills  optional',
  codex: 'reads .agents   no extra write',
  cursor: 'reads .agents   no extra write',
  gemini: 'reads .agents   no extra write',
  opencode: 'reads .agents   no extra write',
};

function shortLocationLabel(kind: LocationKind): string {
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

// ---------------------------------------------------------------------------
// Layout helpers
// ---------------------------------------------------------------------------

function measured(ctx: TuiContext): { width: number; rows: number } {
  return {
    width: Math.max(20, Math.floor(ctx.columns)),
    rows: Math.max(6, Math.floor(ctx.rows)),
  };
}

function hr(width: number, ruleWidth?: number): string {
  const target = ruleWidth ?? 64;
  return theme.muted(`${INDENT}${'─'.repeat(Math.max(8, Math.min(width - 4, target)))}`);
}

function titleLine(text: string, width: number): string {
  return theme.accent(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

function metaLine(text: string, width: number): string {
  return theme.muted(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

function headerBlock(title: string, meta: string[], width: number, ruleWidth?: number): string[] {
  return [titleLine(title, width), ...meta.map((line) => metaLine(line, width)), hr(width, ruleWidth)];
}

function detailDrawerLines(options: {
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

function windowStart(total: number, cursor: number, capacity: number): number {
  if (total <= capacity) return 0;
  let start = Math.max(0, Math.min(cursor - Math.floor(capacity / 2), total - capacity));
  if (cursor < start) start = cursor;
  if (cursor >= start + capacity) start = cursor - capacity + 1;
  return Math.max(0, Math.min(start, total - capacity));
}

function footerLine(parts: readonly string[], width: number, range: string | null): string {
  const all = range ? [range, ...parts] : [...parts];
  let chosen = all;
  while (chosen.length > 1 && displayWidth(chosen.join('  ')) > width - 2) {
    chosen = chosen.slice(0, -1);
  }
  return theme.muted(`${INDENT}${truncateText(chosen.join('  '), Math.max(1, width - 2))}`);
}

interface Layout {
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

function renderLayout(layout: Layout, ctx: TuiContext): string[] {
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

function filterLine(filterText: string, active: boolean, width: number): string {
  if (active) {
    return theme.accent(`${INDENT}Filter: ${truncateText(filterText, Math.max(1, width - 16))}▌`);
  }
  return theme.muted(`${INDENT}Filter: ${truncateText(filterText, Math.max(1, width - 24))} (Esc to clear)`);
}

const FILTER_FOOTER = ['Type to filter', 'Backspace delete', 'Enter done', 'Esc clear'];

// ---------------------------------------------------------------------------
// Plan / result body lines
// ---------------------------------------------------------------------------

type StyleName = 'success' | 'info' | 'warning' | 'danger' | 'muted' | 'accent' | 'title';

function styled(text: string, style: StyleName, colorEnabled: boolean): string {
  if (!colorEnabled) return text;
  return theme[style](text);
}

function planLinePlain(item: PlanItem, cursor: boolean, nameW: number, dirW: number, detailW: number): string {
  let marker = '?';
  let detail = '';
  switch (item.action) {
    case 'install':
      marker = '+';
      detail = item.overwrite ? 'overwrite (replace differing dir)' : 'install';
      break;
    case 'update':
      marker = '~';
      detail = 'update (overwrite local edits)';
      break;
    case 'remove':
      marker = '-';
      detail = item.requiresExtraConfirm
        ? `remove (modified: ${diffSummaryText(item.counts) || 'differs'})`
        : 'remove (matches snapshot)';
      break;
    case 'skip':
      marker = '=';
      detail = item.skippedConflict ? 'conflict skipped' : 'up to date, skipped';
      break;
    case 'conflict':
      marker = '!';
      detail = item.conflictMessage ?? 'target conflict';
      break;
  }
  const skill = padRight(truncateText(item.skill, nameW), nameW);
  const dir = padRight(truncateText(item.dirDisplay, dirW), dirW);
  const detailText = truncateText(detail, Math.max(1, detailW));
  return `  ${cursor ? '>' : ' '} ${marker} ${skill} -> ${dir}  ${detailText}`;
}

function planLineStyle(item: PlanItem): StyleName {
  switch (item.action) {
    case 'install':
      return 'success';
    case 'update':
      return 'info';
    case 'remove':
      return 'danger';
    case 'conflict':
      return 'warning';
    default:
      return 'muted';
  }
}

function planItemLines(
  plan: Plan,
  cursor: number,
  colorEnabled: boolean,
  width: number,
): { items: string[] } {
  const totalWidth = Math.max(20, width - 2);
  let maxName = 4;
  let maxDir = 4;
  for (const item of plan.items) {
    maxName = Math.max(maxName, displayWidth(item.skill));
    maxDir = Math.max(maxDir, displayWidth(item.dirDisplay));
  }
  const avail = totalWidth - 10; // "  > + " (6) + " -> " (4)
  const nameW = Math.max(6, Math.min(maxName, Math.floor(avail * 0.32)));
  const dirW = Math.max(6, Math.min(maxDir, Math.floor(avail * 0.26)));
  const detailW = Math.max(4, avail - nameW - dirW);
  const items = plan.items.map((item, index) => {
    const isCursor = index === cursor;
    const plain = planLinePlain(item, isCursor, nameW, dirW, detailW);
    if (!colorEnabled) return plain;
    if (isCursor) return theme.cursor(plain);
    const markerIndex = 4;
    const marker = plain[markerIndex] ?? '?';
    const rest = plain.slice(markerIndex + 1);
    const style = planLineStyle(item);
    return `${plain.slice(0, markerIndex)}${theme[style](marker)}${rest}`;
  });
  return { items };
}

function planSummaryLines(plan: Plan, colorEnabled: boolean, width: number): string[] {
  const summary = summarizePlan(plan);
  const lines: string[] = [];
  if (plan.command === 'install') {
    const skills = new Set(plan.items.map((item) => item.skill)).size;
    lines.push(
      `${INDENT}Total: ${skills} skill(s) x ${plan.locations.length} dir(s) = ${plan.items.length} item(s) (${summary.actionableCount} write(s))`,
    );
    const parts = [`new ${summary.newCount}`, `unchanged ${summary.sameSkipCount}`];
    if (summary.overwriteCount > 0) parts.push(`overwrite ${summary.overwriteCount}`);
    parts.push(`conflict ${summary.conflictCount}`);
    if (summary.conflictCount > 0) {
      lines.push(
        `${INDENT}Status: ${parts
          .map((part, index) => (index === parts.length - 1 ? styled(part, 'warning', colorEnabled) : part))
          .join('  ')}`,
      );
      lines.push(theme.muted(`${INDENT}Conflicts found: you will be prompted per item; invalid targets are never overwritten.`));
    } else {
      lines.push(theme.muted(`${INDENT}Status: ${parts.join('  ')}`));
    }
  } else if (plan.command === 'update') {
    const skills = new Set(plan.items.map((item) => item.skill)).size;
    lines.push(`${INDENT}Total: update ${summary.updateCount} item(s) (${skills} skill(s))`);
    lines.push(theme.muted(`${INDENT}Updating overwrites local changes; skills removed from the snapshot are kept.`));
  } else {
    const modified = plan.items.filter((item) => item.action === 'remove' && item.requiresExtraConfirm).length;
    const pending = plan.items.filter((item) => item.action === 'remove').length;
    const parts = [`remove ${pending}`];
    if (summary.conflictCount > 0) parts.push(`conflict ${summary.conflictCount}`);
    lines.push(`${INDENT}Total: ${parts.join(', ')}`);
    if (modified > 0) {
      lines.push(theme.muted(`${INDENT}${modified} directory(s) have local changes and require an extra confirmation.`));
    }
  }
  return lines.map((line) => truncateAnsi(line, Math.max(1, width)));
}

function planActionLabel(item: PlanItem, isUpdate: boolean): string {
  switch (item.action) {
    case 'install':
      return item.overwrite ? 'overwrite' : 'new';
    case 'update':
      return 'update';
    case 'remove':
      return item.requiresExtraConfirm ? 'remove (modified)' : 'remove';
    case 'skip':
      return item.skippedConflict ? 'conflict skipped' : 'unchanged, skip';
    case 'conflict':
      return isUpdate ? 'conflict' : 'conflict (resolve)';
  }
}

/** Grouped preview lines: group -> skill + description -> target dirs. */
function groupedPlanLines(plan: Plan, ctx: TuiContext, colorEnabled: boolean, width: number): string[] {
  const skillMap = new Map(ctx.snapshot.skills.map((skill) => [skill.name, skill]));
  const isUpdate = plan.command === 'update';
  const groups = new Map<string, Map<string, PlanItem[]>>();
  for (const item of plan.items) {
    let groupMap = groups.get(item.group);
    if (!groupMap) {
      groupMap = new Map();
      groups.set(item.group, groupMap);
    }
    const list = groupMap.get(item.skill);
    if (list) list.push(item);
    else groupMap.set(item.skill, [item]);
  }
  const lines: string[] = [];
  for (const [group, skillMapItems] of groups) {
    lines.push(theme.accent(`${INDENT}${group}`));
    for (const [skillName, items] of skillMapItems) {
      const desc = (skillMap.get(skillName)?.description ?? '').replace(/\s+/g, ' ');
      const nameW = displayWidth(skillName);
      const descW = Math.max(6, width - 4 - 2 - nameW - 2);
      lines.push(
        `${INDENT}  ${theme.title(skillName)}${desc ? `  ${theme.muted(truncateText(desc, descW))}` : ''}`,
      );
      for (const item of items) {
        const label = planActionLabel(item, isUpdate);
        const style: StyleName =
          item.action === 'conflict'
            ? 'warning'
            : item.action === 'skip'
              ? 'muted'
              : item.action === 'remove'
                ? 'danger'
                : item.action === 'update'
                  ? 'info'
                  : 'success';
        const line = `${INDENT}    ${theme.muted('->')} ${item.dirDisplay}  ${styled(label, style, colorEnabled)}`;
        lines.push(truncateAnsi(line, width));
      }
    }
  }
  return lines;
}

function uninstallPreviewLines(plan: Plan, colorEnabled: boolean, width: number): string[] {
  const lines: string[] = [];
  for (const item of plan.items) {
    if (item.action === 'skip') continue;
    const suffix = item.contentModified ? '  [modified]' : '';
    const conflict = item.action === 'conflict' ? `  (conflict: ${item.conflictMessage ?? 'cannot remove'})` : '';
    const target = `${item.dirDisplay}/${item.skill}`;
    const plain = `${INDENT}${item.action === 'conflict' ? '! ' : '- '}${target}${suffix}${conflict}`;
    if (item.action === 'conflict') {
      lines.push(truncateAnsi(styled(plain, 'warning', colorEnabled), width));
    } else if (item.contentModified) {
      lines.push(truncateAnsi(styled(plain, 'danger', colorEnabled), width));
    } else {
      lines.push(truncateAnsi(plain, width));
    }
  }
  return lines;
}

function isSingleFlowEntry(state: TuiState, ctx: TuiContext): boolean {
  return Boolean(ctx.singleFlow && ctx.entryKind === state.kind);
}

function planPreviewScreen(
  state: Extract<TuiState, { kind: 'install-preview' | 'uninstall-preview' | 'update-preview' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const { plan } = state;
  const isInstall = state.kind === 'install-preview';
  const isUpdate = state.kind === 'update-preview';
  const isUninstall = state.kind === 'uninstall-preview';
  const title = isInstall ? 'Install preview' : isUpdate ? 'Update preview' : 'Uninstall preview';
  const header = headerBlock(
    title,
    [
      scopeMeta(plan.scope, ctx),
      isUninstall ? 'Step 4/4 · Confirm removal' : isUpdate ? 'Step 3/3 · Preview & confirm' : 'Step 4/4 · Preview & confirm',
      dirsMeta(plan, ctx),
    ],
    width,
  );
  let bodyItems: string[];
  if (isUninstall) {
    bodyItems = uninstallPreviewLines(plan, colorEnabled, width);
  } else if (state.verbose) {
    bodyItems = groupedPlanLines(plan, ctx, colorEnabled, width);
  } else {
    bodyItems = planItemLines(plan, -1, colorEnabled, width).items;
  }
  if (bodyItems.length === 0) bodyItems = [theme.muted(`${INDENT}Nothing to do.`)];
  const summaryLines = planSummaryLines(plan, colorEnabled, width);
  let confirmText: string;
  if (isInstall) confirmText = 'Proceed with install? [y/N]';
  else if (isUpdate) confirmText = 'Proceed with update? [y/N]';
  else {
    const removable = plan.items.filter((item) => item.action === 'remove').length;
    confirmText = `Remove ${removable} directory(s)? This cannot be undone. [y/N]`;
  }
  const isEntry = isSingleFlowEntry(state, ctx);
  const backLabel = isEntry ? 'cancel' : 'back';
  const confirmHint = isUninstall
    ? `  (q ${backLabel})`
    : `  (v compact/detailed, q ${backLabel})`;
  const bottom = [...summaryLines, '', `${INDENT}${theme.title(confirmText)}${theme.muted(confirmHint)}`];
  const footerParts = isInstall
    ? ['↑↓/k/j scroll', 'y confirm', `n/q/Esc ${backLabel}`, 'v toggle view']
    : isUpdate
      ? ['↑↓/k/j scroll', 'y confirm', `n/q/Esc ${backLabel}`, 'v toggle view']
      : ['↑↓/k/j scroll', 'y confirm', `n/q/Esc ${backLabel}`];
  const offset = Math.min(Math.max(0, state.cursor), Math.max(0, bodyItems.length - 1));
  return renderLayout({ header, items: bodyItems, offset, bottom, footerParts }, ctx);
}

interface ConflictInfo {
  skill: string;
  group: string;
  dirDisplay: string;
  displayPath: string;
  message: string;
  exists: boolean;
}

function conflictInfo(item: PlanItem): ConflictInfo {
  return {
    skill: item.skill,
    group: item.group,
    dirDisplay: item.dirDisplay,
    displayPath: item.displayPath,
    message: item.conflictMessage ?? 'Target conflict',
    exists: item.status === 'differs' || item.status === 'invalid',
  };
}

function conflictScreen(
  state: Extract<TuiState, { kind: 'install-conflict' | 'uninstall-conflict' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const { plan } = state;
  const isInstall = state.kind === 'install-conflict';
  const conflictIndices = plan.items
    .map((item, index) => (item.action === 'conflict' ? index : -1))
    .filter((index) => index !== -1);
  const position = Math.max(1, conflictIndices.indexOf(state.conflictIndex) + 1);
  const total = Math.max(1, conflictIndices.length);
  const title = `Resolve conflict (${position} / ${total})`;
  const item = plan.items[state.conflictIndex];
  const options = isInstall ? conflictOptionsFor(item ?? ({} as PlanItem)) : uninstallConflictOptions();
  const info = item ? conflictInfo(item) : undefined;
  const top: string[] = [];
  if (info) {
    top.push(`${INDENT}Skill: ${theme.title(info.skill)} (${info.group})`);
    top.push(theme.muted(`${INDENT}Target: ${info.displayPath}`));
    for (const line of wrapText(`Details: ${info.message}`, Math.max(10, width - 6))) {
      top.push(`${INDENT}${line}`);
    }
    if (state.kind === 'install-conflict' && item) {
      const statusText =
        item.status === 'differs'
          ? `differs (${diffSummaryText(item.counts) || 'content differs'})`
          : `invalid (${invalidReasonText(item.invalidReason)})`;
      top.push(theme.muted(`${INDENT}Status: ${statusText}`));
    }
    top.push('');
    top.push(`${INDENT}${isInstall ? 'Choose an action:' : 'Choose an action (invalid targets are never removed):'}`);
  }
  const cursor = Math.min(state.cursor, Math.max(0, options.length - 1));
  const optionLines = options.map((option, index) => {
    const isCursor = index === cursor;
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${index + 1}. ${option.label}`;
    return isCursor ? theme.cursor(plain) : plain;
  });
  const header = headerBlock(title, [scopeMeta(plan.scope, ctx)], width);
  void colorEnabled;
  return renderLayout(
    {
      header,
      top,
      items: optionLines,
      cursor,
      footerParts: ['↑↓/k/j select', 'Enter confirm', 'Esc back'],
    },
    ctx,
  );
}

function uninstallExtraScreen(
  state: Extract<TuiState, { kind: 'uninstall-extra' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const { plan } = state;
  const extras = plan.items.filter((item) => item.action === 'remove' && item.requiresExtraConfirm);
  const header = headerBlock('Confirm removing modified skills', [scopeMeta(plan.scope, ctx), dirsMeta(plan, ctx), 'Step 4/4 · Extra confirmation'], width);
  const top = [
    `${INDENT}${styled('These directories differ from the snapshot and may contain local edits:', 'warning', colorEnabled)}`,
    '',
  ];
  const cursor = Math.min(state.cursor, Math.max(0, extras.length - 1));
  const items = extras.map((item, index) => {
    const isCursor = index === cursor;
    const plain = `${INDENT}${isCursor ? '>' : ' '} - ${item.dirDisplay}/${item.skill}  (${diffSummaryText(item.counts) || 'content differs'})`;
    if (!colorEnabled) return plain;
    return isCursor ? theme.cursor(plain) : plain;
  });
  const bottom = ['', `${INDENT}${styled('Remove these directories? This action cannot be undone.', 'warning', colorEnabled)}`, `${INDENT}${theme.title('Confirm removal? [y/N]')}`];
  return renderLayout(
    {
      header,
      top,
      items: items.length > 0 ? items : [theme.muted(`${INDENT}No directories require confirmation.`)],
      cursor,
      bottom,
      footerParts: ['Y confirm removal', 'N/Esc back to preview'],
    },
    ctx,
  );
}

// ---------------------------------------------------------------------------
// Scope / picker screens (install, uninstall, update)
// ---------------------------------------------------------------------------

function scopeScreen(
  state: Extract<TuiState, { kind: 'install-scope' | 'uninstall-scope' | 'update-scope' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const kindLabel = state.kind === 'install-scope' ? 'Install skills' : state.kind === 'uninstall-scope' ? 'Uninstall skills' : 'Update skills';
  const totalSteps = state.kind === 'update-scope' ? 3 : 4;
  const header = headerBlock(
    `${kindLabel} — Select scope`,
    [`Step 1/${totalSteps} · Select scope`, 'Project scope uses cwd; global scope uses your home directory.'],
    width,
  );
  const scopes: Scope[] = ['project', 'global'];
  const cursor = Math.min(state.cursor, scopes.length - 1);
  const items = scopes.map((scope, index) => {
    const env = envForScope(ctx, scope);
    const isCursor = index === cursor;
    const target = displayPath(resolveLocationDir('agents', env), env);
    const name = padRight(scope === 'project' ? 'project' : 'global', 7);
    const rootLabel = scope === 'project' ? `cwd ${env.cwd}` : 'home ~';
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${name}  ${rootLabel}  -> ${target}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    return truncateAnsi(`${INDENT}  ${theme.title(name)}  ${theme.muted(rootLabel)}  -> ${theme.accent(target)}`, width);
  });
  const currentScope = scopes[cursor];
  const bottom = [
    `${INDENT}${theme.muted(
      currentScope === 'project'
        ? 'Project scope affects only the current directory.'
        : 'Global scope writes under your home directory for all projects.',
    )}`,
  ];
  return renderLayout(
    {
      header,
      top: [],
      items,
      cursor,
      bottom,
      footerParts: ['↑↓/k/j move', 'Enter select', 'Esc main menu'],
    },
    ctx,
  );
}

function installSkillsScreen(
  state: Extract<TuiState, { kind: 'install-skills' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width, rows: termRows } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `root: ${env.cwd}` : 'root: ~';
  const rows = visibleInstallSkillRows(state, ctx);
  // Prefix layout: INDENT(2) + cursor(1) + '   '(3) + '[x]'(3) + ' '(1) = 10 cols before skill name
  const SKILL_PREFIX_W = 10;
  let maxName = 10;
  for (const skill of ctx.snapshot.skills) maxName = Math.max(maxName, displayWidth(skill.name));
  const maxNameCap = Math.max(10, Math.min(26, Math.floor((width - SKILL_PREFIX_W) * 0.45)));
  const nameW = Math.max(10, Math.min(maxName, maxNameCap));
  const availDesc = width - SKILL_PREFIX_W - nameW - 2 - 2;
  const descW = availDesc >= 10 ? Math.min(MAX_SKILL_DESC_WIDTH, availDesc) : 0;
  const tableWidth = SKILL_PREFIX_W - 2 + nameW + (descW > 0 ? 2 + descW : 0);

  const header = headerBlock(
    'Install skills — Select skills',
    [
      `Step 2/4 · Scope: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      'Space toggle · Space on group toggles all · a/n all/none · d detail · / filter · Enter next',
    ],
    width,
    tableWidth,
  );
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  const colHeader = `${INDENT}        ${padRight('Skill', nameW)}${descW > 0 ? `  ${padRight('Description', descW)}` : ''}`;
  top.push(colorEnabled ? theme.title(colHeader) : colHeader);

  const cursor = Math.min(state.cursor, Math.max(0, rows.length - 1));
  const items = rows.map((row, index) => {
    const isCursor = index === cursor;
    if (row.kind === 'group') {
      const selectedCount = row.skills.filter((skill) => state.selected.includes(skill.name)).length;
      const plain = `${INDENT}${isCursor ? '>' : ' '} ${row.group}  (${selectedCount}/${row.skills.length})`;
      if (isCursor) return theme.cursor(truncateAnsi(plain, width));
      if (!colorEnabled) return truncateAnsi(plain, width);
      return truncateAnsi(theme.accent(plain), width);
    }
    const skill = row.skill;
    const selected = state.selected.includes(skill.name);
    const box = selected ? '[x]' : '[ ]';
    const compatible = isSkillCompatible(skill, ctx.platform);
    const tagText = compatible ? '' : platformTag(skill, ctx.platform);
    const nameCol = padRight(truncateText(skill.name, nameW), nameW);
    const descRaw = (skill.description ?? '').replace(/\s+/g, ' ').trim();

    let descPlain = '';
    let descStyled = '';
    if (descW > 0) {
      if (tagText) {
        const innerW = descW - displayWidth(tagText) - 1;
        if (innerW >= 4) {
          const truncatedDesc = truncateText(descRaw, innerW);
          descPlain = `${truncatedDesc} ${tagText}`;
          descStyled = `${theme.muted(truncatedDesc)} ${theme.warning(tagText)}`;
        } else {
          descPlain = truncateText(tagText, descW);
          descStyled = theme.warning(descPlain);
        }
      } else {
        descPlain = truncateText(descRaw, descW);
        descStyled = theme.muted(descPlain);
      }
    } else if (tagText) {
      descPlain = tagText;
      descStyled = theme.warning(tagText);
    }

    const plain = `${INDENT}${isCursor ? '>' : ' '}   ${box} ${nameCol}${descPlain ? `  ${descPlain}` : ''}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    const nameStyled = compatible ? theme.title(nameCol) : theme.muted(nameCol);
    return truncateAnsi(`${INDENT}    ${boxStyled} ${nameStyled}${descStyled ? `  ${descStyled}` : ''}`, width);
  });
  const body =
    items.length > 0
      ? items
      : [
          theme.muted(
            `${INDENT}${ctx.snapshot.skills.length === 0 ? 'No skills in built-in snapshot.' : 'No matching skills. Press Esc to clear filter.'}`,
          ),
        ];
  const current = rows[cursor];
  const bottom: string[] = [];
  if (state.detailOpen) {
    if (current?.kind === 'skill') {
      const compatible = isSkillCompatible(current.skill, ctx.platform);
      const tagText = compatible ? '' : `  ${platformTag(current.skill, ctx.platform)}`;
      const detailTitle = colorEnabled
        ? `${INDENT}${theme.muted(`[${current.group}] `)}${theme.title(current.skill.name)}${tagText ? theme.warning(tagText) : ''}`
        : `${INDENT}[${current.group}] ${current.skill.name}${tagText}`;
      bottom.push(
        ...detailDrawerLines({
          title: detailTitle,
          description: current.skill.description ?? '',
          width,
          rows: termRows,
          ruleWidth: tableWidth,
        }),
      );
    } else if (current?.kind === 'group') {
      bottom.push(
        hr(width, tableWidth),
        `${INDENT}${theme.accent(`Group ${current.group}`)}  ${theme.muted(`${current.skills.length} skill(s) — press Space to toggle all`)}`,
      );
    }
  }
  bottom.push(
    `${INDENT}${theme.muted(
      `Selected ${state.selected.length} / ${ctx.snapshot.skills.length} skill(s)${state.selected.length === 0 ? ' (select at least 1)' : ''}`,
    )}`,
  );
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : state.detailOpen
      ? ['↑↓ move', 'Space toggle', 'a/n all/none', 'd/Esc close', '/ filter', 'Enter next']
      : [
          '↑↓ move',
          'Space toggle',
          'a/n all/none',
          'd detail',
          '/ filter',
          'Enter next',
          isSingleFlowEntry(state, ctx) ? 'Esc cancel' : 'Esc back',
        ];
  let skillOrdinal = 0;
  const rangeIndex = rows.map((row) => (row.kind === 'skill' ? ++skillOrdinal : null));
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts, rangeIndex }, ctx);
}

function installAgentsScreen(
  state: Extract<TuiState, { kind: 'install-agents' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `root: ${env.cwd}` : 'root: ~';
  const header = headerBlock(
    'Install skills — Select agents',
    [
      `Step 3/4 · Scope: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      'Universal & compatible agents read .agents/skills; Claude Code can also write .claude/skills.',
    ],
    width,
  );
  const visible = visibleAgents(state.filterText);
  const cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  let maxId = 9;
  for (const id of visible) maxId = Math.max(maxId, id.length);
  const items = visible.map((id, index) => {
    const isCursor = index === cursor;
    const agent = AGENT_MAP.get(id);
    const locked = isAgentLocked(id);
    const checked = isAgentChecked(state, id);
    const box = locked ? '[*]' : checked ? '[x]' : '[ ]';
    const idCol = padRight(id, Math.min(maxId, 10));
    const label = padRight(agent?.label ?? id, 14);
    let note = AGENT_NOTES[id];
    if (id === 'claude' && isAgentDetected('claude', env)) note = '.claude/skills  optional · .claude/ detected';
    const prefix = `${INDENT}${isCursor ? '>' : ' '} `;
    const plainPrefix = `${prefix}${box} ${idCol} ${label} `;
    const noteText = truncateText(note, Math.max(4, width - displayWidth(plainPrefix)));
    const plain = plainPrefix + noteText;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = locked ? theme.locked(box) : checked ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(`${prefix}${boxStyled} ${theme.title(idCol)} ${label} ${theme.muted(noteText)}`, width);
  });
  const body = items.length > 0 ? items : [theme.muted(`${INDENT}No matching agents. Press Esc to clear filter.`)];
  const claudeOn = isAgentChecked(state, 'claude');
  const bottom = [
    theme.muted(`${INDENT}Write dirs: ${claudeOn ? '.agents/skills, .claude/skills (universal + claude)' : '.agents/skills (universal only)'}`),
    theme.muted(`${INDENT}Selected ${state.selectedSkills.length} skill(s)`),
  ];
  const backHint = isSingleFlowEntry(state, ctx)
    ? 'Esc cancel'
    : state.backToList
      ? 'Esc list'
      : 'Esc back';
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓ move', 'Space toggle', 'a/n all/none', '/ filter', 'Enter next', backHint];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function uninstallSkillsScreen(
  state: Extract<TuiState, { kind: 'uninstall-skills' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width, rows: termRows } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `root: ${env.cwd}` : 'root: ~';
  const allChoices = uninstallChoices(ctx, state.scope);
  const visible = visibleUninstallChoices(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));
  let maxName = 10;
  let maxLocs = displayWidth('Installed in');
  for (const choice of visible) {
    maxName = Math.max(maxName, displayWidth(choice.skill.name));
    maxLocs = Math.max(maxLocs, displayWidth(choice.installedKinds.map(shortLocationLabel).join(' ')));
  }
  const nameW = Math.max(10, Math.min(maxName, Math.max(10, Math.floor(width * 0.4))));
  const locW = Math.max(12, Math.min(maxLocs, Math.max(12, width - 10 - nameW - 2)));
  const tableWidth = 6 + nameW + 2 + locW;
  const header = headerBlock(
    'Uninstall skills — Select skills',
    [
      `Step 2/4 · Scope: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      'Sorted by name · Space toggle · a/n all/none · d detail · / filter · Tab scope · Enter next',
    ],
    width,
    tableWidth,
  );
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  if (visible.length > 0) {
    const colHeader = `${INDENT}      ${padRight('Skill', nameW)}  ${padRight('Installed in', locW)}`;
    top.push(colorEnabled ? theme.title(colHeader) : colHeader);
  }
  const items = visible.map((choice, index) => {
    const isCursor = index === cursor;
    const selected = state.selected.includes(choice.skill.name);
    const box = selected ? '[x]' : '[ ]';
    const nameCol = padRight(truncateText(choice.skill.name, nameW), nameW);
    const kinds = choice.installedKinds.map(shortLocationLabel).join(' ');
    const kindsCol = padRight(truncateText(kinds, locW), locW);
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${nameCol}  ${kindsCol}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(
      `${INDENT}  ${boxStyled} ${theme.title(nameCol)}  ${theme.accent(kindsCol)}`,
      width,
    );
  });
  let body: string[];
  if (items.length > 0) body = items;
  else if (allChoices.length === 0) {
    body = [
      theme.muted(`${INDENT}No skills from this repository are installed in ${state.scope} scope.`),
      theme.muted(`${INDENT}Press Tab to switch scope, or run \`sk uninstall -g --skill <name>\`.`),
    ];
  } else {
    body = [theme.muted(`${INDENT}No matching skills. Press Esc to clear filter.`)];
  }
  const bottom: string[] = [];
  const current = visible[cursor];
  if (state.detailOpen && current) {
    const kinds = current.installedKinds.map(shortLocationLabel).join(' ');
    const detailTitle = colorEnabled
      ? `${INDENT}${theme.muted(`[${current.skill.group}] `)}${theme.title(current.skill.name)}  ${theme.accent(`(${kinds})`)}`
      : `${INDENT}[${current.skill.group}] ${current.skill.name}  (${kinds})`;
    bottom.push(
      ...detailDrawerLines({
        title: detailTitle,
        description: current.skill.description ?? '',
        width,
        rows: termRows,
        ruleWidth: tableWidth,
      }),
    );
  }
  bottom.push(`${INDENT}${theme.muted(`Selected ${state.selected.length} / ${allChoices.length} skill(s)${state.selected.length === 0 ? ' (select at least 1)' : ''}`)}`);
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : state.detailOpen
      ? ['↑↓ move', 'Space', 'a/n', 'd/Esc close', 'Tab scope', 'Enter next']
      : ['↑↓ move', 'Space', 'a/n', 'd detail', '/ filter', 'Tab scope', 'Enter next', isSingleFlowEntry(state, ctx) ? 'Esc cancel' : 'Esc back'];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function uninstallLocationsScreen(
  state: Extract<TuiState, { kind: 'uninstall-locations' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `root: ${env.cwd}` : 'root: ~';
  const header = headerBlock(
    'Uninstall skills — Select locations',
    [
      `Step 3/4 · Scope: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      `Skills: ${state.skillNames.join(', ')}`,
    ],
    width,
  );
  const kinds = uninstallLocationKinds(ctx, state.scope, state.skillNames);
  const cursor = Math.min(state.cursor, Math.max(0, kinds.length - 1));
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  const items = kinds.map((kind, index) => {
    const isCursor = index === cursor;
    const selected = state.selectedKinds.includes(kind);
    const box = selected ? '[x]' : '[ ]';
    const rawLabel = displayPath(resolveLocationDir(kind, env), env) || LOCATION_LABELS[kind];
    const labelW = Math.max(16, ...kinds.map((k) => displayWidth(displayPath(resolveLocationDir(k, env), env) || LOCATION_LABELS[k])));
    const label = padRight(rawLabel, Math.min(labelW, Math.max(16, width - 28)));
    const impact = `affects ${locationImpact(kind)}`;
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${label}  ${impact}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(`${INDENT}  ${boxStyled} ${theme.title(label)}  ${theme.muted(impact)}`, width);
  });
  const body = items.length > 0 ? items : [theme.muted(`${INDENT}No removable locations for the selected skills.`)];
  const bottom = [
    `${INDENT}${theme.muted('Selected skills will be removed from checked locations (all checked by default).')}`,
    `${INDENT}${theme.muted(`Selected ${state.selectedKinds.length} / ${kinds.length} location(s)`)}`,
  ];
  const footerParts = [
    '↑↓ move',
    'Space toggle',
    'a/n all/none',
    'Enter next',
    isSingleFlowEntry(state, ctx) ? 'Esc cancel' : 'Esc back',
  ];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function scopeMeta(scope: Scope, ctx: TuiContext): string {
  const env = envForScope(ctx, scope);
  if (scope === 'global') return `Scope: global · root: ~ (${env.home})`;
  return `Scope: project · root: ${env.cwd}`;
}

function dirsMeta(plan: Plan, ctx: TuiContext): string {
  const env = envForScope(ctx, plan.scope);
  const dirs = plan.locations.map((kind) => displayPath(resolveLocationDir(kind, env), env));
  return `Targets: ${dirs.length > 0 ? dirs.join(', ') : '-'}`;
}

function mainScreen(state: Extract<TuiState, { kind: 'main' }>, ctx: TuiContext): string[] {
  const { width, rows } = measured(ctx);
  const lines: string[] = [];
  const skillCount = ctx.snapshot.skills.length;
  if (width >= 60) {
    for (const bannerLine of BANNER_LINES) {
      lines.push(theme.accent(bannerLine));
    }
    lines.push('');
    lines.push(`${INDENT}${theme.title('@koco-co/skills')}  ${theme.muted(`v${ctx.version} · ${skillCount} built-in skills`)}`);
    lines.push(hr(width));
  } else {
    lines.push('');
    lines.push(`${INDENT}${theme.accent(`@koco-co/skills  v${ctx.version}`)}`);
    lines.push(hr(width));
  }

  const orderedMenu = MAIN_MENU_ACTIONS.map(
    (action) => MENU_ITEMS.find((entry) => MENU_ACTION_BY_ID[entry.id] === action)!,
  );
  const labelWidth = Math.max(
    ...orderedMenu.map((item) => displayWidth(`${item.key}. ${item.label}`)),
  );
  const descWidth = width - 4 - labelWidth - 2;
  const cursor = Math.min(state.cursor, orderedMenu.length - 1);
  orderedMenu.forEach((item, index) => {
    const label = padRight(`${item.key}. ${item.label}`, labelWidth);
    const isCursor = index === cursor;
    const desc = descWidth >= 6 && item.description ? truncateText(item.description, descWidth) : '';
    if (isCursor) {
      lines.push(theme.cursor(`${INDENT}> ${label}${desc ? `  ${desc}` : ''}`));
    } else {
      lines.push(`${INDENT}  ${label}${desc ? `  ${theme.muted(desc)}` : ''}`);
    }
  });
  lines.push(hr(width));
  const footer = footerLine(['↑↓ select', 'Enter confirm', '0-6 jump', 'Q quit'], width, null);
  // Keep the menu compact on short terminals: drop the banner if it does not fit.
  const maxLines = Math.max(6, rows);
  if (lines.length + 1 > maxLines) {
    return [...lines.slice(lines.length - (maxLines - 1)), footer];
  }
  return [...lines, footer];
}

function updateSkillsScreen(
  state: Extract<TuiState, { kind: 'update-skills' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width, rows: termRows } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `root: ${env.cwd}` : 'root: ~';
  const allChoices = updateChoices(ctx, state.scope);
  const visible = visibleUpdateChoices(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));
  let maxName = 10;
  let maxDiff = displayWidth('Diff');
  for (const choice of visible) {
    maxName = Math.max(maxName, displayWidth(choice.skill.name));
    maxDiff = Math.max(maxDiff, displayWidth(diffSummaryText(choice.counts) || 'content differs'));
  }
  const nameW = Math.max(10, Math.min(maxName, Math.max(10, Math.floor(width * 0.36))));
  const locW = 16;
  const diffW = Math.max(10, Math.min(maxDiff, Math.max(10, width - 10 - nameW - 2 - locW - 2)));
  const tableWidth = 6 + nameW + 2 + locW + 2 + diffW;
  const header = headerBlock(
    'Update skills — Select skills',
    [
      `Step 2/3 · Scope: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      'Sorted by name · only differing copies shown · Space toggle · a/n all/none · d detail · Tab scope',
    ],
    width,
    tableWidth,
  );
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  if (visible.length > 0) {
    const colHeader = `${INDENT}      ${padRight('Skill', nameW)}  ${padRight('Installed in', locW)}  ${padRight('Diff', diffW)}`;
    top.push(colorEnabled ? theme.title(colHeader) : colHeader);
  }
  const items = visible.map((choice, index) => {
    const isCursor = index === cursor;
    const selected = state.selected.includes(choice.skill.name);
    const box = selected ? '[x]' : '[ ]';
    const nameCol = padRight(truncateText(choice.skill.name, nameW), nameW);
    const dirs = choice.dirs.map(shortLocationLabel).join(' ');
    const dirsCol = padRight(truncateText(dirs, locW), locW);
    const detail = diffSummaryText(choice.counts) || 'content differs';
    const detailCol = padRight(truncateText(detail, diffW), diffW);
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${nameCol}  ${dirsCol}  ${detailCol}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(
      `${INDENT}  ${boxStyled} ${theme.title(nameCol)}  ${theme.accent(dirsCol)}  ${theme.warning(detailCol)}`,
      width,
    );
  });
  let body: string[];
  if (items.length > 0) body = items;
  else if (allChoices.length === 0) {
    body = [
      theme.muted(`${INDENT}No updates available in ${state.scope} scope; installed skills are up to date.`),
      theme.muted(`${INDENT}Press Tab to switch scope, or run \`sk update --self\` to upgrade the CLI.`),
    ];
  } else {
    body = [theme.muted(`${INDENT}No matching skills. Press Esc to clear filter.`)];
  }
  const bottom: string[] = [];
  const current = visible[cursor];
  if (state.detailOpen && current) {
    const detail = diffSummaryText(current.counts) || 'content differs';
    const detailTitle = colorEnabled
      ? `${INDENT}${theme.muted(`[${current.skill.group}] `)}${theme.title(current.skill.name)}  ${theme.warning(`(${detail})`)}`
      : `${INDENT}[${current.skill.group}] ${current.skill.name}  (${detail})`;
    bottom.push(
      ...detailDrawerLines({
        title: detailTitle,
        description: current.skill.description ?? '',
        width,
        rows: termRows,
        ruleWidth: tableWidth,
      }),
    );
  }
  if (allChoices.length > 0) {
    bottom.push(`${INDENT}${theme.warning('[!] Updating overwrites local changes')}`);
  }
  bottom.push(`${INDENT}${theme.muted(`Selected ${state.selected.length} / ${allChoices.length} differing skill(s)${state.selected.length === 0 ? ' (select at least 1)' : ''}`)}`);
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : state.detailOpen
      ? ['↑↓ move', 'Space', 'a/n', 'd/Esc close', 'Tab scope', 'Enter preview']
      : ['↑↓ move', 'Space', 'a/n', 'd detail', '/ filter', 'Tab scope', 'Enter preview', isSingleFlowEntry(state, ctx) ? 'Esc cancel' : 'Esc back'];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function cellText(status: ListRow['status'] | undefined): { text: string; style: StyleName } {
  switch (status) {
    case 'same':
      return { text: 'yes', style: 'success' };
    case 'differs':
      return { text: 'yes*', style: 'warning' };
    case 'invalid':
      return { text: '!', style: 'danger' };
    default:
      return { text: '-', style: 'muted' };
  }
}

const LOCATION_HEADERS: Record<LocationKind, string> = {
  agents: '.agents',
  claude: '.claude',
  cursor: '.cursor',
  gemini: '.gemini',
  opencode: '.opencode',
};

const LOCATION_WIDTHS: Record<LocationKind, number> = {
  agents: 7,
  claude: 7,
  cursor: 7,
  gemini: 7,
  opencode: 9,
};

function columnsForWidth(width: number): LocationKind[] {
  if (width >= 82) return ['agents', 'claude', 'cursor', 'gemini', 'opencode'];
  if (width >= 66) return ['agents', 'claude', 'cursor'];
  return ['agents', 'claude'];
}

function listScreen(state: Extract<TuiState, { kind: 'list' }>, ctx: TuiContext): string[] {
  const { width, rows: termRows } = measured(ctx);
  const entries = visibleListEntries(state, ctx);
  const rows = visibleListRows(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, rows.length - 1));
  const kinds = columnsForWidth(width);
  const statusW = width >= 76 ? 13 : 10;
  const headerCells = kinds.map((kind) => padRight(LOCATION_HEADERS[kind], LOCATION_WIDTHS[kind]));
  const locBlock = headerCells.join('  ');
  // Exact column budget: INDENT(2) + marker(2) + skillW + '  '(2) + locBlock + '  '(2) + statusW
  const fixed = 2 + 2 + 2 + displayWidth(locBlock) + 2 + statusW;
  let maxSkillLabel = 12;
  for (const skill of ctx.snapshot.skills) maxSkillLabel = Math.max(maxSkillLabel, displayWidth(skill.name) + 2);
  const maxAllowedSkillW = Math.max(8, width - fixed);
  const skillW = Math.min(Math.max(maxSkillLabel, 18), maxAllowedSkillW);
  const tableWidth = 2 + skillW + 2 + displayWidth(locBlock) + 2 + statusW;
  const env = state.scope === 'project' ? ctx.envProject : ctx.envGlobal;
  const installedInfo = buildInstalledHint(entries);
  const header = headerBlock(
    'Installed skills',
    [`Scope: ${scopeLabel(state.scope)} · root: ${state.scope === 'project' ? env.cwd : env.home}`, installedInfo],
    width,
    tableWidth,
  );
  const top: string[] = [];
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  const anyInstalled = entries.some((entry) => entry.summary.installed || entry.summary.kind === 'invalid');
  if (!anyInstalled && entries.length > 0) {
    top.push(`${INDENT}${theme.warning('No installed skills yet')}`);
  } else if (entries.length === 0) {
    top.push(`${INDENT}${theme.warning(`No matching skills: ${state.filterText}`)}`);
  }
  top.push(theme.title(`${INDENT}  ${padRight('Skill', skillW)}  ${locBlock}  ${padRight('Status', statusW)}`));
  const items = rows.map((row, index) => {
    const isCursor = index === cursor;
    if (row.kind === 'group') {
      const installedCount = row.entries.filter((entry) => entry.summary.installed).length;
      const label = `${row.group}  (${row.entries.length} total, ${installedCount} installed)`;
      const plain = `${INDENT}${isCursor ? '>' : ' '} ${truncateText(label, Math.max(8, width - 4))}`;
      return isCursor ? theme.cursor(plain) : theme.accent(plain);
    }
    const entry = row.entry;
    const skillLabel = `  ${entry.skill.name}`;
    const skillCol = padRight(truncateText(skillLabel, skillW), skillW);
    const cellTexts = kinds.map((kind) => {
      const cell = cellText(entry.cells[kind]?.status);
      return { plain: padRight(cell.text, LOCATION_WIDTHS[kind]), style: cell.style };
    });
    const summaryStyle: StyleName =
      entry.summary.kind === 'current'
        ? 'success'
        : entry.summary.kind === 'differs'
          ? 'warning'
          : entry.summary.kind === 'invalid'
            ? 'danger'
            : 'muted';
    const summaryPlain = padRight(truncateText(entry.summary.label, statusW), statusW);
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${skillCol}  ${cellTexts.map((c) => c.plain).join('  ')}  ${summaryPlain}`;
    if (isCursor) return theme.cursor(plain);
    const cells = cellTexts.map((c) => theme[c.style](c.plain)).join('  ');
    return `${INDENT}  ${skillCol}  ${cells}  ${theme[summaryStyle](summaryPlain)}`;
  });
  const detailLines: string[] = [];
  const selectedRow = rows[cursor];
  if (state.detailOpen) {
    if (selectedRow?.kind === 'group') {
      const installedCount = selectedRow.entries.filter((entry) => entry.summary.installed).length;
      detailLines.push(
        hr(width, tableWidth),
        `${INDENT}${theme.accent(`Group ${selectedRow.group}`)}  ${theme.muted(`${selectedRow.entries.length} skill(s) (${installedCount} installed) — press i/Enter to install group`)}`,
      );
    } else if (selectedRow?.kind === 'entry') {
      const selected = selectedRow.entry;
      const invalidDetails = kinds
        .filter((kind) => selected.cells[kind]?.status === 'invalid')
        .map((kind) => `${LOCATION_HEADERS[kind]} (${invalidReasonText(selected.cells[kind]?.reason)})`);
      const extraLines =
        invalidDetails.length > 0
          ? [theme.danger(`${INDENT}Invalid: ${truncateText(invalidDetails.join('; '), Math.max(8, width - 12))}`)]
          : [];
      const detailTitle =
        theme.muted(`${INDENT}[${selected.skill.group}] `) +
        theme.title(selected.skill.name) +
        theme.muted(`  (${selected.summary.label})`);
      detailLines.push(
        ...detailDrawerLines({
          title: detailTitle,
          description: selected.skill.description ?? '',
          extraLines,
          width,
          rows: termRows,
          ruleWidth: tableWidth,
        }),
      );
    }
  } else if (selectedRow?.kind === 'entry') {
    const selected = selectedRow.entry;
    const invalidDetails = kinds
      .filter((kind) => selected.cells[kind]?.status === 'invalid')
      .map((kind) => `${LOCATION_HEADERS[kind]} (${invalidReasonText(selected.cells[kind]?.reason)})`);
    if (invalidDetails.length > 0) {
      detailLines.push(theme.danger(`${INDENT}Invalid: ${truncateText(invalidDetails.join('; '), Math.max(8, width - 12))}`));
    }
  } else if (rows.length === 0) {
    detailLines.push(theme.muted(`${INDENT}No matching skills. Press Esc to clear filter or q to go back.`));
  }
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : state.detailOpen
      ? ['↑↓ move', 'i/Enter install', 'd/Esc close', 'Tab scope', '/ filter', 'q back']
      : ['↑↓ move', 'i/Enter install', 'd detail', 'Tab scope', '/ filter', 'q/Esc back'];
  let ordinal = 0;
  const rangeIndex = rows.map((row) => (row.kind === 'entry' ? ++ordinal : null));
  if (rows.length === 0) {
    return renderLayout(
      {
        header,
        top,
        items: [theme.muted(`${INDENT}(no matches)`)],
        cursor: 0,
        bottom: detailLines,
        footerParts,
      },
      ctx,
    );
  }
  return renderLayout({ header, top, items, cursor, bottom: detailLines, footerParts, rangeIndex }, ctx);
}

function buildInstalledHint(entries: readonly ListEntry[]): string {
  const installed = entries.filter((entry) => entry.summary.installed).length;
  const differs = entries.filter((entry) => entry.summary.kind === 'differs').length;
  const invalid = entries.filter((entry) => entry.summary.kind === 'invalid').length;
  const parts = [`${installed} installed`];
  if (differs > 0) parts.push(`${differs} differing`);
  if (invalid > 0) parts.push(`${invalid} invalid`);
  return `${entries.length} built-in skills; ${parts.join(', ')}`;
}

// ---------------------------------------------------------------------------
// Help / version
// ---------------------------------------------------------------------------

const TUI_SHORTCUTS: string[] = [
  'Shortcuts:',
  '  ↑/↓ or k/j     Move cursor (wraps around menus and lists)',
  '  Space          Toggle item (group header toggles entire group; [*] is locked)',
  '  a / n          Select all / none (locked items unchanged)',
  '  d              Toggle full description drawer (skill lists)',
  '  /              Filter list (letters do not trigger shortcuts; Esc clears)',
  '  Enter          Confirm / next / install from list',
  '  q / Esc        Go back (exits on main menu)',
  '  Ctrl+C         Cancel and exit (code 130)',
  '  Tab            Uninstall / update / list: switch project / global',
  '  1-6 / 0        Jump directly to a main menu item',
  '  Q              Quit from main menu or result screen',
  'Install flow:   scope -> skills -> agents -> preview -> conflicts -> execute -> result',
  'Uninstall flow: scope -> skills -> locations -> preview -> conflicts -> execute -> result',
  'Update flow:    scope -> differing skills -> preview -> execute -> result',
  'Note: non-interactive / --json writes require --yes or --dry-run.',
  'Note: differing targets require --force non-interactively; invalid targets are never overwritten.',
  'Note: running via npx prints upgrade commands only for `sk update --self`.',
  'Note: Windows Terminal / PowerShell supported; set NO_COLOR=1 or --no-color to disable colors.',
];

/** Build the help page body (already styled and wrapped to the terminal width). */
export function helpBody(ctx: TuiContext): string[] {
  const { width } = measured(ctx);
  const contentWidth = Math.max(16, width - 4);
  const out: string[] = [];
  const pushRaw = (raw: string): void => {
    if (raw.trim() === '') {
      out.push('');
      return;
    }
    for (const part of wrapText(raw, contentWidth)) out.push(`${INDENT}${part}`);
  };
  for (const raw of rootHelp().split('\n')) pushRaw(raw);
  out.push('');
  for (const raw of TUI_SHORTCUTS) pushRaw(raw);
  return out;
}

function helpScreen(state: Extract<TuiState, { kind: 'help' }>, ctx: TuiContext): string[] {
  const { width } = measured(ctx);
  const header = headerBlock('Help', [`Shortcuts, commands, and examples · v${ctx.version}`], width);
  const body = helpBody(ctx);
  return renderLayout(
    {
      header,
      items: body,
      offset: state.cursor,
      footerParts: ['↑↓/k/j scroll', 'Enter/Q/Esc main menu'],
    },
    ctx,
  );
}

/** Build the version page body. */
export function versionBody(ctx: TuiContext): string[] {
  const snapshot = ctx.snapshot;
  const lines: string[] = [];
  lines.push(`${INDENT}${theme.title('@koco-co/skills')}  ${theme.accent(`v${ctx.version}`)}`);
  lines.push('');
  lines.push(`${INDENT}CLI version: ${ctx.version}`);
  lines.push(`${INDENT}Snapshot: ${snapshot.commit} (${snapshot.generatedAt})`);
  lines.push(`${INDENT}Skills: ${snapshot.skills.length}`);
  lines.push(`${INDENT}Platform: ${ctx.platform} · Node ${ctx.nodeVersion}`);
  lines.push('');
  lines.push(
    `${INDENT}Project dir: ${displayPath(resolveLocationDir('agents', ctx.envProject), ctx.envProject)} (root: ${ctx.envProject.cwd})`,
  );
  lines.push(
    `${INDENT}Global dir: ${displayPath(resolveLocationDir('agents', ctx.envGlobal), ctx.envGlobal)} (root: ${ctx.envGlobal.home})`,
  );
  lines.push(`${INDENT}XDG_CONFIG_HOME: ${xdgConfigHomeOf(ctx.envGlobal)}`);
  lines.push('');
  lines.push(theme.muted(`${INDENT}Aliases pointing to this CLI: sk / skill / skills`));
  return lines;
}

function versionScreen(state: Extract<TuiState, { kind: 'version' }>, ctx: TuiContext): string[] {
  const { width } = measured(ctx);
  void state;
  const header = headerBlock('Version', [], width);
  return renderLayout(
    {
      header,
      items: versionBody(ctx),
      offset: 0,
      footerParts: ['Enter/Q/Esc main menu'],
    },
    ctx,
  );
}

// ---------------------------------------------------------------------------
// Progress / result / notice
// ---------------------------------------------------------------------------

function progressScreen(state: Extract<TuiState, { kind: 'progress' }>, ctx: TuiContext, colorEnabled: boolean): string[] {
  const { width } = measured(ctx);
  const plan = state.plan;
  const title = plan.command === 'install' ? 'Installing…' : plan.command === 'uninstall' ? 'Uninstalling…' : 'Updating…';
  const header = headerBlock(title, [scopeMeta(plan.scope, ctx), dirsMeta(plan, ctx)], width);
  const entries = state.entries;
  let anchor = entries.findIndex((entry) => entry.state === 'working');
  if (anchor === -1) anchor = entries.findIndex((entry) => entry.state === 'pending');
  if (anchor === -1) anchor = entries.length - 1;
  anchor = Math.max(0, anchor);
  const items = entries.map((entry) => progressLine(entry, colorEnabled, width));
  if (items.length === 0) items.push(theme.muted(`${INDENT}Nothing to execute.`));
  const done = entries.filter((entry) => entry.state === 'done' || entry.state === 'failed' || entry.state === 'skipped').length;
  const total = entries.length;
  const current = entries.find((entry) => entry.state === 'working') ?? entries.find((entry) => entry.state === 'pending');
  const barWidth = Math.max(6, Math.min(24, width - 44));
  const filled = total > 0 ? Math.min(barWidth, Math.round((done / total) * barWidth)) : 0;
  const bar = `[${'#'.repeat(filled)}${'.'.repeat(Math.max(0, barWidth - filled))}]`;
  const verb = plan.command === 'install' ? 'Install' : plan.command === 'uninstall' ? 'Uninstall' : 'Update';
  const progressText = `${verb} [${bar}] ${done}/${total}${current ? `  current: ${current.item.skill} -> ${current.item.dirDisplay}` : ''}`;
  const top = [`${INDENT}${theme.accent(progressText)}`];
  return renderLayout(
    {
      header,
      top,
      items,
      cursor: anchor,
      footerParts: ['Working…', 'Ctrl+C cancel and clean up'],
    },
    ctx,
  );
}

function progressLine(entry: ProgressEntry, colorEnabled: boolean, width: number): string {
  const name = entry.item.skill;
  const dir = entry.item.dirDisplay;
  const base = `${INDENT}  `;
  switch (entry.state) {
    case 'pending':
      return theme.muted(`${base}· ${name} -> ${dir}  (pending)`);
    case 'working': {
      const extra = entry.copyText !== undefined ? `  (${entry.copyText})` : '';
      return truncateAnsi(`${base}${styled(`… ${name} -> ${dir}  (running)${extra}`, 'accent', colorEnabled)}`, width);
    }
    case 'done': {
      const action = entry.result?.action;
      const marker = action === 'installed' ? '+' : action === 'updated' ? '~' : action === 'removed' ? '-' : '=';
      const label = action === 'installed' ? 'installed' : action === 'updated' ? 'updated' : action === 'removed' ? 'removed' : 'done';
      const style: StyleName = action === 'installed' ? 'success' : action === 'updated' ? 'info' : action === 'removed' ? 'danger' : 'muted';
      return `${base}${theme[style](`${marker} ${name} -> ${dir}  (${label})`)}`;
    }
    case 'failed': {
      const err = entry.result?.error;
      const summaryText = err ? `[failed] ${err.skill ?? name} -> ${err.path ?? dir}  (${err.code}: ${err.message})` : `failed ${name} -> ${dir}`;
      return truncateAnsi(`${base}${styled(summaryText, 'danger', colorEnabled)}`, width);
    }
    case 'skipped':
      return theme.muted(`${base}= ${name} -> ${dir}  (skipped)`);
    default:
      return `${base}= ${name} -> ${dir}`;
  }
}

interface DirectoryStat {
  dir: string;
  success: number;
  skipped: number;
  failed: number;
  conflict: number;
}

function directoryStats(report: ExecutionReport): DirectoryStat[] {
  const map = new Map<string, DirectoryStat>();
  for (const result of report.results) {
    const key = result.dirDisplay;
    let stat = map.get(key);
    if (!stat) {
      stat = { dir: key, success: 0, skipped: 0, failed: 0, conflict: 0 };
      map.set(key, stat);
    }
    switch (result.action) {
      case 'installed':
      case 'updated':
      case 'removed':
        stat.success += 1;
        break;
      case 'skipped':
        stat.skipped += 1;
        break;
      case 'conflict':
        stat.conflict += 1;
        break;
      default:
        stat.failed += 1;
        break;
    }
  }
  return [...map.values()];
}

function errorKey(error: ErrorInfo): string {
  return `${error.code}\u0000${error.skill ?? ''}\u0000${error.path ?? ''}\u0000${error.message}`;
}

/** Build the scrollable body lines of a result screen. */
export function resultBody(report: ExecutionReport, colorEnabled: boolean, width: number): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const planByKey = new Map<string, PlanItem>();
  for (const item of report.plan.items) {
    planByKey.set(`${item.skill}\u0000${item.locationKind}\u0000${item.targetPath}`, item);
  }
  for (const result of report.results) {
    const planItem = planByKey.get(`${result.skill}\u0000${result.locationKind}\u0000${result.targetPath}`);
    const overwrite = planItem?.overwrite ?? false;
    switch (result.action) {
      case 'installed':
        lines.push(theme.success(`${INDENT}+ ${result.skill} -> ${result.displayPath}  (installed${overwrite ? ', overwritten' : ''})`));
        break;
      case 'updated':
        lines.push(theme.info(`${INDENT}~ ${result.skill} -> ${result.displayPath}  (updated)`));
        break;
      case 'removed':
        lines.push(theme.danger(`${INDENT}- ${result.skill} -> ${result.displayPath}  (removed)`));
        if (result.warning) lines.push(theme.warning(`${INDENT}  warning: ${result.warning}`));
        break;
      case 'skipped': {
        let label = 'skipped';
        if (result.reason === 'conflict-skipped') label = 'conflict skipped';
        else if (result.reason === 'already-current') label = 'up to date, skipped';
        else if (result.reason === 'preflight-aborted') label = 'preflight failed, skipped';
        else if (result.reason === 'dry-run') label = 'would run';
        lines.push(theme.muted(`${INDENT}= ${result.skill} -> ${result.displayPath}  (${label})`));
        break;
      }
      case 'conflict':
      case 'failed': {
        const err = result.error;
        if (err) {
          seen.add(errorKey(err));
          const kind = result.action === 'conflict' ? 'conflict' : 'error';
          lines.push(styled(formatErrorLine(err, kind), kind === 'conflict' ? 'warning' : 'danger', colorEnabled));
        } else {
          const label = result.action === 'conflict' ? '[conflict]' : '[failed]';
          lines.push(
            styled(`${INDENT}${label} ${result.skill} -> ${result.displayPath}`, result.action === 'conflict' ? 'warning' : 'danger', colorEnabled),
          );
        }
        break;
      }
      default:
        lines.push(`${INDENT}? ${result.skill} -> ${result.displayPath}`);
    }
  }
  for (const error of report.errors) {
    if (seen.has(errorKey(error))) continue;
    const kind = error.code === 'E_CONFLICT' || error.code === 'E_INVALID_TARGET' ? 'conflict' : 'error';
    lines.push(styled(formatErrorLine(error, kind), kind === 'conflict' ? 'warning' : 'danger', colorEnabled));
  }
  if (lines.length === 0) {
    lines.push(theme.muted(`${INDENT}No operations were executed.`));
  }

  const summary = summarizeResults(report.results);
  const success = summary.installed + summary.updated + summary.removed;
  lines.push('');
  const parts = [`ok ${success}`, `skipped ${summary.skipped}`, `failed ${summary.failed}`];
  if (summary.conflict > 0) parts.push(`conflict ${summary.conflict}`);
  const summaryText = `${INDENT}Summary: ${parts.join('  ')}`;
  lines.push(
    summary.failed > 0 || summary.conflict > 0
      ? `${INDENT}Summary: ${parts.map((part, index) => (index === 0 ? theme.success(part) : index === 2 && summary.failed > 0 ? theme.danger(part) : part)).join('  ')}`
      : theme.success(summaryText),
  );
  for (const stat of directoryStats(report)) {
    const statParts = [`ok ${stat.success}`, `skipped ${stat.skipped}`, `failed ${stat.failed}`];
    if (stat.conflict > 0) statParts.push(`conflict ${stat.conflict}`);
    lines.push(theme.muted(`${INDENT}Dir ${stat.dir}: ${statParts.join(', ')}`));
  }
  return lines.map((line) => truncateAnsi(line, Math.max(1, width)));
}

function resultTitle(command: ExecutionReport['command'], exitCode: number): string {
  const base = command === 'install' ? 'Install complete' : command === 'uninstall' ? 'Uninstall complete' : 'Update complete';
  return exitCode === 0 ? base : `${base} (with failures or conflicts)`;
}

function resultScreen(state: Extract<TuiState, { kind: 'result' }>, ctx: TuiContext, colorEnabled: boolean): string[] {
  const { width } = measured(ctx);
  const report = state.report;
  const header = headerBlock(resultTitle(report.command, report.exitCode), [`Scope: ${scopeLabel(report.scope)}`], width);
  const body = resultBody(report, colorEnabled, width);
  const footerParts = ctx.singleFlow
    ? ['↑↓/k/j scroll', 'Enter/Q/Esc quit']
    : ['↑↓/k/j scroll', 'Enter main menu', 'Q/Esc quit'];
  return renderLayout(
    {
      header,
      items: body,
      offset: state.cursor,
      footerParts,
    },
    ctx,
  );
}

function noticeScreen(state: Extract<TuiState, { kind: 'notice' }>, ctx: TuiContext): string[] {
  const { width } = measured(ctx);
  const header = headerBlock(state.title, [], width);
  const items = state.lines.map((line) => (line === '' ? '' : `${INDENT}${line}`));
  const footerParts = ctx.singleFlow
    ? ['↑↓/k/j scroll', 'Enter/Q/Esc quit']
    : ['↑↓/k/j scroll', 'Enter main menu', 'Q/Esc quit'];
  return renderLayout(
    {
      header,
      items,
      offset: state.cursor,
      footerParts,
    },
    ctx,
  );
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Render the current state into framed lines (without cursor positioning or
 * line separators). Each line is guaranteed to fit within `ctx.columns`.
 */
export function renderTui(state: TuiState, ctx: TuiContext, options: { color?: boolean } = {}): string[] {
  const colorEnabled = options.color ?? false;
  // Very narrow terminals: keep the TUI session alive and explain how to recover,
  // instead of crashing or dumping a broken layout. 40..59 columns still render.
  if (ctx.columns < 40) {
    return [
      '',
      `  Terminal too narrow (${ctx.columns} cols)`,
      '  Resize to at least 40 columns to continue, or press q / Esc to quit.',
    ];
  }
  switch (state.kind) {
    case 'main':
      return mainScreen(state, ctx);
    case 'install-scope':
    case 'uninstall-scope':
    case 'update-scope':
      return scopeScreen(state, ctx, colorEnabled);
    case 'install-skills':
      return installSkillsScreen(state, ctx, colorEnabled);
    case 'install-agents':
      return installAgentsScreen(state, ctx, colorEnabled);
    case 'uninstall-skills':
      return uninstallSkillsScreen(state, ctx, colorEnabled);
    case 'uninstall-locations':
      return uninstallLocationsScreen(state, ctx, colorEnabled);
    case 'update-skills':
      return updateSkillsScreen(state, ctx, colorEnabled);
    case 'install-preview':
    case 'uninstall-preview':
    case 'update-preview':
      return planPreviewScreen(state, ctx, colorEnabled);
    case 'install-conflict':
    case 'uninstall-conflict':
      return conflictScreen(state, ctx, colorEnabled);
    case 'uninstall-extra':
      return uninstallExtraScreen(state, ctx, colorEnabled);
    case 'list':
      return listScreen(state, ctx);
    case 'help':
      return helpScreen(state, ctx);
    case 'version':
      return versionScreen(state, ctx);
    case 'progress':
      return progressScreen(state, ctx, colorEnabled);
    case 'result':
      return resultScreen(state, ctx, colorEnabled);
    case 'notice':
      return noticeScreen(state, ctx);
    default:
      return [];
  }
}

/** Convenience for tests: strip ANSI and trim trailing spaces from rendered lines. */
export function renderPlain(state: TuiState, ctx: TuiContext): string[] {
  return renderTui(state, ctx, { color: false }).map((line) => line.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\s+$/, ''));
}
