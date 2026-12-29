import { displayPath, resolveLocationDir, xdgConfigHomeOf } from '../../agents.js';
import { summarizeResults } from '../../executor.js';
import { BANNER_LINES, MENU_ITEMS, rootHelp } from '../../help.js';
import { formatErrorLine, scopeLabel } from '../../output.js';
import { theme } from '../../style.js';
import type { ExecutionReport } from '../../executor.js';
import type { ErrorInfo, PlanItem } from '../../types.js';
import {
  MAIN_MENU_ACTIONS,
  type ProgressEntry,
  type TuiContext,
  type TuiState,
} from '../state.js';
import { displayWidth, padRight, truncateAnsi, truncateText, wrapText } from '../text.js';
import {
  INDENT,
  MENU_ACTION_BY_ID,
  dirsMeta,
  footerLine,
  headerBlock,
  hr,
  measured,
  renderLayout,
  scopeMeta,
  shortLocationLabel,
  styled,
  windowStart,
  type StyleName,
} from './layout.js';

export function mainScreen(state: Extract<TuiState, { kind: 'main' }>, ctx: TuiContext): string[] {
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

export function helpScreen(state: Extract<TuiState, { kind: 'help' }>, ctx: TuiContext): string[] {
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

export function versionScreen(state: Extract<TuiState, { kind: 'version' }>, ctx: TuiContext): string[] {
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


export function progressScreen(state: Extract<TuiState, { kind: 'progress' }>, ctx: TuiContext, colorEnabled: boolean): string[] {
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

export function resultScreen(state: Extract<TuiState, { kind: 'result' }>, ctx: TuiContext, colorEnabled: boolean): string[] {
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

export function noticeScreen(state: Extract<TuiState, { kind: 'notice' }>, ctx: TuiContext): string[] {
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
