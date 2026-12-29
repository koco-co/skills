import { displayPath, locationImpact } from '../../agents.js';
import { summarizePlan } from '../../plan.js';
import { diffSummaryText, invalidReasonText } from '../../status.js';
import { theme } from '../../style.js';
import type { Plan, PlanItem } from '../../types.js';
import {
  conflictOptionsFor,
  uninstallConflictOptions,
  type TuiContext,
  type TuiState,
} from '../state.js';
import { displayWidth, padRight, truncateAnsi, truncateText, wrapText } from '../text.js';
import {
  INDENT,
  dirsMeta,
  headerBlock,
  hr,
  isSingleFlowEntry,
  measured,
  renderLayout,
  scopeMeta,
  styled,
  windowStart,
  type StyleName,
} from './layout.js';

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


export function planPreviewScreen(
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

export function conflictScreen(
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

export function uninstallExtraScreen(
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
