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
import { displayWidth, padRight, truncateAnsi, truncateText, wrapText } from './text.js';

const INDENT = '  ';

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
  universal: '.agents/skills  必装',
  claude: '.claude/skills  可选',
  codex: '读取 .agents  无需额外写入',
  cursor: '读取 .agents  无需额外写入',
  gemini: '读取 .agents  无需额外写入',
  opencode: '读取 .agents  无需额外写入',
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

function hr(width: number): string {
  return theme.muted(`${INDENT}${'─'.repeat(Math.max(8, Math.min(width - 4, 64)))}`);
}

function titleLine(text: string, width: number): string {
  return theme.accent(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

function metaLine(text: string, width: number): string {
  return theme.muted(`${INDENT}${truncateText(text, Math.max(1, width - 4))}`);
}

function headerBlock(title: string, meta: string[], width: number): string[] {
  return [titleLine(title, width), ...meta.map((line) => metaLine(line, width)), hr(width)];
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
    return theme.accent(`${INDENT}过滤: ${truncateText(filterText, Math.max(1, width - 16))}▌`);
  }
  return theme.muted(`${INDENT}过滤: ${truncateText(filterText, Math.max(1, width - 24))}（Esc 清除）`);
}

const FILTER_FOOTER = ['输入以过滤', 'Backspace 删除', 'Enter 完成', 'Esc 清除'];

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
      detail = item.overwrite ? '覆盖安装（用内置版本替换有差异目录）' : '新增安装';
      break;
    case 'update':
      marker = '~';
      detail = '更新（用内置版本覆盖本地差异）';
      break;
    case 'remove':
      marker = '-';
      detail = item.requiresExtraConfirm
        ? `删除（内容已修改：${diffSummaryText(item.counts) || '有差异'}）`
        : '删除（内容一致）';
      break;
    case 'skip':
      marker = '=';
      detail = item.skippedConflict ? '已跳过冲突' : '已是最新，跳过';
      break;
    case 'conflict':
      marker = '!';
      detail = item.conflictMessage ?? '目标冲突';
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
      `${INDENT}合计: ${skills} 个 Skill x ${plan.locations.length} 个目录 = ${plan.items.length} 项（需写入 ${summary.actionableCount} 项）`,
    );
    const parts = [`新增 ${summary.newCount}`, `相同跳过 ${summary.sameSkipCount}`];
    if (summary.overwriteCount > 0) parts.push(`覆盖 ${summary.overwriteCount}`);
    parts.push(`冲突 ${summary.conflictCount}`);
    if (summary.conflictCount > 0) {
      lines.push(
        `${INDENT}状态: ${parts
          .map((part, index) => (index === parts.length - 1 ? styled(part, 'warning', colorEnabled) : part))
          .join('  ')}`,
      );
      lines.push(theme.muted(`${INDENT}存在冲突项：确认后将逐个询问处理方式，无效目标不会被覆盖。`));
    } else {
      lines.push(theme.muted(`${INDENT}状态: ${parts.join('  ')}`));
    }
  } else if (plan.command === 'update') {
    const skills = new Set(plan.items.map((item) => item.skill)).size;
    lines.push(`${INDENT}合计: 更新 ${summary.updateCount} 项（${skills} 个 Skill）`);
    lines.push(theme.muted(`${INDENT}更新会用内置版本覆盖本地差异，不删除快照中已移除的 Skill。`));
  } else {
    const modified = plan.items.filter((item) => item.action === 'remove' && item.requiresExtraConfirm).length;
    const pending = plan.items.filter((item) => item.action === 'remove').length;
    const parts = [`待删除 ${pending} 项`];
    if (summary.conflictCount > 0) parts.push(`冲突 ${summary.conflictCount} 项`);
    lines.push(`${INDENT}合计: ${parts.join('，')}`);
    if (modified > 0) {
      lines.push(theme.muted(`${INDENT}其中 ${modified} 个目录内容已被修改，确认后需再次确认。`));
    }
  }
  return lines.map((line) => truncateAnsi(line, Math.max(1, width)));
}

function planActionLabel(item: PlanItem, isUpdate: boolean): string {
  switch (item.action) {
    case 'install':
      return item.overwrite ? '覆盖安装' : '新增';
    case 'update':
      return '更新';
    case 'remove':
      return item.requiresExtraConfirm ? '删除（内容已修改）' : '删除';
    case 'skip':
      return item.skippedConflict ? '已跳过冲突' : '相同，跳过';
    case 'conflict':
      return isUpdate ? '冲突' : '冲突，待处理';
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
    const suffix = item.contentModified ? '  [内容已修改]' : '';
    const conflict = item.action === 'conflict' ? `  （冲突：${item.conflictMessage ?? '目标不可删除'}）` : '';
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
  const title = isInstall ? '安装预览' : isUpdate ? '更新预览' : '卸载预览';
  const header = headerBlock(
    title,
    [
      scopeMeta(plan.scope, ctx),
      isUninstall ? '步骤 4/4 · 确认删除' : isUpdate ? '步骤 3/3 · 预览与确认' : '步骤 4/4 · 预览与确认',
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
  if (bodyItems.length === 0) bodyItems = [theme.muted(`${INDENT}没有需要处理的项。`)];
  const summaryLines = planSummaryLines(plan, colorEnabled, width);
  let confirmText: string;
  if (isInstall) confirmText = '确认安装? [y/N]';
  else if (isUpdate) confirmText = '确认更新? [y/N]';
  else {
    const removable = plan.items.filter((item) => item.action === 'remove').length;
    confirmText = `将删除 ${removable} 个目录，不可恢复。确认? [y/N]`;
  }
  const isEntry = isSingleFlowEntry(state, ctx);
  const backLabel = isEntry ? '取消' : '返回上一步';
  const confirmHint = isUninstall
    ? `  (q ${isEntry ? '取消' : '返回'})`
    : `  (v 切换简略/详细, q ${isEntry ? '取消' : '返回'})`;
  const bottom = [...summaryLines, '', `${INDENT}${theme.title(confirmText)}${theme.muted(confirmHint)}`];
  const footerParts = isInstall
    ? ['↑↓/k/j 滚动', 'y 确认安装', `n/q/Esc ${backLabel}`, 'v 切换简略/详细']
    : isUpdate
      ? ['↑↓/k/j 滚动', 'y 确认更新', `n/q/Esc ${backLabel}`, 'v 切换简略/详细']
      : ['↑↓/k/j 滚动', 'y 确认删除', `n/q/Esc ${backLabel}`];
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
    message: item.conflictMessage ?? '目标存在冲突',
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
  const title = `处理冲突（${position} / ${total}）`;
  const item = plan.items[state.conflictIndex];
  const options = isInstall ? conflictOptionsFor(item ?? ({} as PlanItem)) : uninstallConflictOptions();
  const info = item ? conflictInfo(item) : undefined;
  const top: string[] = [];
  if (info) {
    top.push(`${INDENT}Skill: ${theme.title(info.skill)}（${info.group}）`);
    top.push(theme.muted(`${INDENT}目标: ${info.displayPath}`));
    for (const line of wrapText(`说明: ${info.message}`, Math.max(10, width - 6))) {
      top.push(`${INDENT}${line}`);
    }
    if (state.kind === 'install-conflict' && item) {
      const statusText =
        item.status === 'differs'
          ? `有差异（${diffSummaryText(item.counts) || '内容不同'}）`
          : `无效（${invalidReasonText(item.invalidReason)}）`;
      top.push(theme.muted(`${INDENT}当前状态: ${statusText}`));
    }
    top.push('');
    top.push(`${INDENT}${isInstall ? '请选择处理方式:' : '请选择处理方式（无效目标不会被删除）:'}`);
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
      footerParts: ['↑↓/k/j 选择', 'Enter 确认', 'Esc 返回预览'],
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
  const header = headerBlock('二次确认：删除已修改的 Skill', [scopeMeta(plan.scope, ctx), dirsMeta(plan, ctx), '步骤 4/4 · 确认删除'], width);
  const top = [
    `${INDENT}${styled('以下目录内容与内置版本不一致，可能包含本地修改或旧版本：', 'warning', colorEnabled)}`,
    '',
  ];
  const cursor = Math.min(state.cursor, Math.max(0, extras.length - 1));
  const items = extras.map((item, index) => {
    const isCursor = index === cursor;
    const plain = `${INDENT}${isCursor ? '>' : ' '} - ${item.dirDisplay}/${item.skill}  （${diffSummaryText(item.counts) || '内容有差异'}）`;
    if (!colorEnabled) return plain;
    return isCursor ? theme.cursor(plain) : plain;
  });
  const bottom = ['', `${INDENT}${styled('确认仍要删除以上目录吗？此操作不可撤销。', 'warning', colorEnabled)}`, `${INDENT}${theme.title('确认删除? [y/N]')}`];
  return renderLayout(
    {
      header,
      top,
      items: items.length > 0 ? items : [theme.muted(`${INDENT}没有需要确认的目录。`)],
      cursor,
      bottom,
      footerParts: ['Y 确认删除', 'N/Esc 返回预览'],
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
  const kindLabel = state.kind === 'install-scope' ? '安装 Skill' : state.kind === 'uninstall-scope' ? '卸载 Skill' : '更新 Skill';
  const totalSteps = state.kind === 'update-scope' ? 3 : 4;
  const header = headerBlock(
    `${kindLabel} — 选择作用域`,
    [`步骤 1/${totalSteps} · 选择作用域`, '项目级以当前目录为根；全局级以用户主目录为根。'],
    width,
  );
  const scopes: Scope[] = ['project', 'global'];
  const cursor = Math.min(state.cursor, scopes.length - 1);
  const items = scopes.map((scope, index) => {
    const env = envForScope(ctx, scope);
    const isCursor = index === cursor;
    const target = displayPath(resolveLocationDir('agents', env), env);
    const name = padRight(scope === 'project' ? '项目级' : '全局级', 6);
    const rootLabel = scope === 'project' ? `当前目录 ${env.cwd}` : '用户主目录 ~';
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${name}  ${rootLabel}  -> ${target}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    return truncateAnsi(`${INDENT}  ${theme.title(name)}  ${theme.muted(rootLabel)}  -> ${theme.accent(target)}`, width);
  });
  const currentScope = scopes[cursor];
  const bottom = [
    `${INDENT}${theme.muted(
      currentScope === 'project'
        ? '项目级只影响当前目录，不会修改用户主目录。'
        : '全局级会写入用户主目录，影响本机所有项目。',
    )}`,
  ];
  return renderLayout(
    {
      header,
      top: [],
      items,
      cursor,
      bottom,
      footerParts: ['↑↓/k/j 移动', 'Enter 选择', 'Esc 返回主菜单'],
    },
    ctx,
  );
}

function installSkillsScreen(
  state: Extract<TuiState, { kind: 'install-skills' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `根目录: ${env.cwd}` : '根目录: ~（用户主目录）';
  const header = headerBlock(
    '安装 Skill — 选择 Skill',
    [
      `步骤 2/4 · 作用域: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      'Space 勾选 · 组标题 Space 整组切换 · a 全选 / n 清空 · / 过滤 · Enter 下一步',
    ],
    width,
  );
  const rows = visibleInstallSkillRows(state, ctx);
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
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
    const tag = compatible ? '' : `  ${platformTag(skill, ctx.platform)}`;
    const prefix = `${INDENT}${isCursor ? '>' : ' '} ${box} `;
    const descRaw = (skill.description ?? '').replace(/\s+/g, ' ');
    const descW = Math.max(0, width - displayWidth(prefix) - displayWidth(skill.name) - displayWidth(tag) - 2);
    const desc = descW >= 4 ? truncateText(descRaw, descW) : '';
    const plain = `${prefix}${skill.name}${desc ? `  ${desc}` : ''}${tag}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    const nameStyled = compatible ? theme.title(skill.name) : theme.muted(skill.name);
    const tagStyled = tag ? theme.warning(tag) : '';
    return truncateAnsi(`${INDENT}  ${boxStyled} ${nameStyled}${desc ? `  ${theme.muted(desc)}` : ''}${tagStyled}`, width);
  });
  const body =
    items.length > 0
      ? items
      : [
          theme.muted(
            `${INDENT}${ctx.snapshot.skills.length === 0 ? '内置快照中没有任何 Skill。' : '没有匹配的 Skill，按 Esc 清除过滤。'}`,
          ),
        ];
  const current = rows[cursor];
  const bottom: string[] = [
    `${INDENT}${theme.muted(
      `已选 ${state.selected.length} / ${ctx.snapshot.skills.length} 个 Skill${state.selected.length === 0 ? '（请至少选择 1 个）' : ''}`,
    )}`,
  ];
  if (current?.kind === 'skill') {
    const desc = (current.skill.description ?? '').replace(/\s+/g, ' ');
    bottom.push(
      `${INDENT}${theme.muted(`${current.group} / ${current.skill.name}: ${truncateText(desc, Math.max(8, width - 8))}`)}`,
    );
  } else if (current?.kind === 'group') {
    bottom.push(`${INDENT}${theme.muted(`分组 ${current.group}: 共 ${current.skills.length} 个 Skill，按 Space 整组切换`)}`);
  }
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓/k/j 移动', 'Space 勾选', 'a 全选', 'n 清空', '/ 过滤', 'Enter 下一步', isSingleFlowEntry(state, ctx) ? 'Esc 取消' : 'Esc 返回'];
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
  const rootMeta = state.scope === 'project' ? `根目录: ${env.cwd}` : '根目录: ~（用户主目录）';
  const header = headerBlock(
    '安装 Skill — 选择 Agent',
    [
      `步骤 3/4 · 作用域: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      '通用与兼容型 Agent 读取 .agents/skills；Claude Code 可额外写入 .claude/skills。',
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
    if (id === 'claude' && isAgentDetected('claude', env)) note = '.claude/skills  可选 · 已检测到 .claude/';
    const prefix = `${INDENT}${isCursor ? '>' : ' '} `;
    const plainPrefix = `${prefix}${box} ${idCol} ${label} `;
    const noteText = truncateText(note, Math.max(4, width - displayWidth(plainPrefix)));
    const plain = plainPrefix + noteText;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = locked ? theme.locked(box) : checked ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(`${prefix}${boxStyled} ${theme.title(idCol)} ${label} ${theme.muted(noteText)}`, width);
  });
  const body = items.length > 0 ? items : [theme.muted(`${INDENT}没有匹配的 Agent，按 Esc 清除过滤。`)];
  const claudeOn = isAgentChecked(state, 'claude');
  const bottom = [
    theme.muted(`${INDENT}将写入: ${claudeOn ? '.agents/skills、.claude/skills（universal + claude）' : '.agents/skills（仅 universal）'}`),
    theme.muted(`${INDENT}已选 ${state.selectedSkills.length} 个 Skill`),
  ];
  const backHint = isSingleFlowEntry(state, ctx)
    ? 'Esc 取消'
    : state.backToList
      ? 'Esc 返回列表'
      : 'Esc 返回上一步';
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓/k/j 移动', 'Space 切换', 'a 全选', 'n 清空', '/ 过滤', 'Enter 下一步', backHint];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function uninstallSkillsScreen(
  state: Extract<TuiState, { kind: 'uninstall-skills' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `根目录: ${env.cwd}` : '根目录: ~（用户主目录）';
  const allChoices = uninstallChoices(ctx, state.scope);
  const header = headerBlock(
    '卸载 Skill — 选择要卸载的 Skill',
    [
      `步骤 2/4 · 作用域: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      '按名称排序 · Space 勾选 · a 全选 / n 清空 · / 过滤 · Tab 切换项目/全局 · Enter 下一步',
    ],
    width,
  );
  const visible = visibleUninstallChoices(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  let maxName = 5;
  for (const choice of visible) maxName = Math.max(maxName, displayWidth(choice.skill.name));
  const nameW = Math.max(10, Math.min(maxName, Math.max(10, Math.floor(width * 0.4))));
  const items = visible.map((choice, index) => {
    const isCursor = index === cursor;
    const selected = state.selected.includes(choice.skill.name);
    const box = selected ? '[x]' : '[ ]';
    const kinds = choice.installedKinds.map(shortLocationLabel).join(' ');
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${padRight(truncateText(choice.skill.name, nameW), nameW)}  ${kinds}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(
      `${INDENT}  ${boxStyled} ${theme.title(padRight(truncateText(choice.skill.name, nameW), nameW))}  ${theme.accent(kinds)}`,
      width,
    );
  });
  let body: string[];
  if (items.length > 0) body = items;
  else if (allChoices.length === 0) {
    body = [
      theme.muted(`${INDENT}${state.scope === 'project' ? '当前项目' : '全局'}未安装本仓库的 Skill。`),
      theme.muted(`${INDENT}可按 Tab 切换作用域，或使用 sk uninstall -g --skill <name> 卸载全局安装。`),
    ];
  } else {
    body = [theme.muted(`${INDENT}没有匹配的 Skill，按 Esc 清除过滤。`)];
  }
  const bottom = [`${INDENT}${theme.muted(`已选 ${state.selected.length} / ${allChoices.length} 个 Skill${state.selected.length === 0 ? '（请至少选择 1 个）' : ''}`)}`];
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓ 移动', 'Space 勾选', 'a/n 全选/清空', '/ 过滤', 'Tab 作用域', 'Enter 下一步', isSingleFlowEntry(state, ctx) ? 'Esc 取消' : 'Esc 返回'];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function uninstallLocationsScreen(
  state: Extract<TuiState, { kind: 'uninstall-locations' }>,
  ctx: TuiContext,
  colorEnabled: boolean,
): string[] {
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `根目录: ${env.cwd}` : '根目录: ~（用户主目录）';
  const header = headerBlock(
    '卸载 Skill — 选择安装位置',
    [
      `步骤 3/4 · 作用域: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      `Skill: ${state.skillNames.join('、')}`,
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
    const impact = `影响 ${locationImpact(kind)}`;
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${label}  ${impact}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(`${INDENT}  ${boxStyled} ${theme.title(label)}  ${theme.muted(impact)}`, width);
  });
  const body = items.length > 0 ? items : [theme.muted(`${INDENT}这些 Skill 当前没有可卸载的位置。`)];
  const bottom = [
    `${INDENT}${theme.muted('将删除所选位置中上述 Skill 的目录；安装时写入的位置默认全选。')}`,
    `${INDENT}${theme.muted(`已选 ${state.selectedKinds.length} / ${kinds.length} 个位置`)}`,
  ];
  const footerParts = [
    '↑↓/k/j 移动',
    'Space 勾选',
    'a 全选',
    'n 清空',
    'Enter 下一步',
    isSingleFlowEntry(state, ctx) ? 'Esc 取消' : 'Esc 返回上一步',
  ];
  return renderLayout({ header, top, items: body, cursor, bottom, footerParts }, ctx);
}

function scopeMeta(scope: Scope, ctx: TuiContext): string {
  const env = envForScope(ctx, scope);
  if (scope === 'global') return `作用域: 全局级 · 根目录: ~（${env.home}）`;
  return `作用域: 项目级 · 根目录: ${env.cwd}`;
}

function dirsMeta(plan: Plan, ctx: TuiContext): string {
  const env = envForScope(ctx, plan.scope);
  const dirs = plan.locations.map((kind) => displayPath(resolveLocationDir(kind, env), env));
  return `目标目录: ${dirs.length > 0 ? dirs.join('、') : '-'}`;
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
    lines.push(`${INDENT}${theme.title('@koco-co/skills')}  ${theme.muted(`v${ctx.version} · 内置 ${skillCount} 个 Skill`)}`);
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
  const footer = footerLine(['↑↓ 选择', 'Enter 确认', '数字键直达', 'Q 退出'], width, null);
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
  const { width } = measured(ctx);
  const env = envForScope(ctx, state.scope);
  const rootMeta = state.scope === 'project' ? `根目录: ${env.cwd}` : '根目录: ~（用户主目录）';
  const allChoices = updateChoices(ctx, state.scope);
  const header = headerBlock(
    '更新 Skill — 选择要更新的 Skill',
    [
      `步骤 2/3 · 作用域: ${SCOPE_LABELS[state.scope]} · ${rootMeta}`,
      '按名称排序 · 仅列出与内置版本有差异的已安装 Skill · Space 勾选 · a 全选 / n 清空 · Tab 切换项目/全局',
    ],
    width,
  );
  const visible = visibleUpdateChoices(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, visible.length - 1));
  const top: string[] = [];
  if (state.hint !== undefined) top.push(`${INDENT}${theme.warning(state.hint)}`);
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  let maxName = 5;
  for (const choice of visible) maxName = Math.max(maxName, displayWidth(choice.skill.name));
  const nameW = Math.max(10, Math.min(maxName, Math.max(10, Math.floor(width * 0.36))));
  const items = visible.map((choice, index) => {
    const isCursor = index === cursor;
    const selected = state.selected.includes(choice.skill.name);
    const box = selected ? '[x]' : '[ ]';
    const dirs = choice.dirs.map(shortLocationLabel).join(' ');
    const detail = diffSummaryText(choice.counts) || '内容有差异';
    const plain = `${INDENT}${isCursor ? '>' : ' '} ${box} ${padRight(truncateText(choice.skill.name, nameW), nameW)}  ${padRight(dirs, 16)} ${detail}`;
    if (isCursor) return theme.cursor(truncateAnsi(plain, width));
    if (!colorEnabled) return truncateAnsi(plain, width);
    const boxStyled = selected ? theme.selected(box) : theme.muted(box);
    return truncateAnsi(
      `${INDENT}  ${boxStyled} ${theme.title(padRight(truncateText(choice.skill.name, nameW), nameW))}  ${theme.accent(padRight(dirs, 16))} ${theme.warning(detail)}`,
      width,
    );
  });
  let body: string[];
  if (items.length > 0) body = items;
  else if (allChoices.length === 0) {
    body = [
      theme.muted(`${INDENT}${state.scope === 'project' ? '当前项目' : '全局'}没有可更新的 Skill，所有已安装的 Skill 都是最新版本。`),
      theme.muted(`${INDENT}可按 Tab 切换作用域，或使用 sk update --self 更新 CLI。`),
    ];
  } else {
    body = [theme.muted(`${INDENT}没有匹配的 Skill，按 Esc 清除过滤。`)];
  }
  const bottom: string[] = [];
  if (allChoices.length > 0) {
    bottom.push(`${INDENT}${theme.warning('[!] 更新会覆盖本地修改')}`);
  }
  bottom.push(`${INDENT}${theme.muted(`已选 ${state.selected.length} / ${allChoices.length} 个有差异的 Skill${state.selected.length === 0 ? '（请至少选择 1 个）' : ''}`)}`);
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓ 移动', 'Space 勾选', 'a/n 全选/清空', '/ 过滤', 'Tab 作用域', 'Enter 预览', isSingleFlowEntry(state, ctx) ? 'Esc 取消' : 'Esc 返回'];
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
  const { width } = measured(ctx);
  const entries = visibleListEntries(state, ctx);
  const rows = visibleListRows(state, ctx);
  const cursor = Math.min(state.cursor, Math.max(0, rows.length - 1));
  const kinds = columnsForWidth(width);
  const statusW = width >= 76 ? 13 : 10;
  const headerCells = kinds.map((kind) => padRight(LOCATION_HEADERS[kind], LOCATION_WIDTHS[kind]));
  const locBlock = headerCells.join('  ');
  // Exact column budget: INDENT(2) + marker(2) + skillW + '  '(2) + locBlock + '  '(2) + statusW
  const fixed = 2 + 2 + 2 + displayWidth(locBlock) + 2 + statusW;
  const skillW = Math.max(8, width - fixed);
  const env = state.scope === 'project' ? ctx.envProject : ctx.envGlobal;
  const installedInfo = buildInstalledHint(entries);
  const header = headerBlock(
    '查看已安装',
    [`作用域: ${scopeLabel(state.scope)} · 根目录: ${state.scope === 'project' ? env.cwd : env.home}`, installedInfo],
    width,
  );
  const top: string[] = [];
  if (state.filterActive || state.filterText !== '') top.push(filterLine(state.filterText, state.filterActive, width));
  const anyInstalled = entries.some((entry) => entry.summary.installed || entry.summary.kind === 'invalid');
  if (!anyInstalled && entries.length > 0) {
    top.push(`${INDENT}${theme.warning('尚无已安装的 Skill')}`);
  } else if (entries.length === 0) {
    top.push(`${INDENT}${theme.warning(`没有匹配的 Skill：${state.filterText}`)}`);
  }
  top.push(theme.title(`${INDENT}  ${padRight('Skill', skillW)}  ${locBlock}  ${padRight('状态', statusW)}`));
  const items = rows.map((row, index) => {
    const isCursor = index === cursor;
    if (row.kind === 'group') {
      const installedCount = row.entries.filter((entry) => entry.summary.installed).length;
      const label = `${row.group}  (${row.entries.length} 个 · 已装 ${installedCount})`;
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
  if (selectedRow?.kind === 'group') {
    const installedCount = selectedRow.entries.filter((entry) => entry.summary.installed).length;
    detailLines.push(
      theme.muted(
        `${INDENT}分组 ${selectedRow.group}: 共 ${selectedRow.entries.length} 个 Skill（已装 ${installedCount}），按 i/Enter 安装整组`,
      ),
    );
  } else if (selectedRow?.kind === 'entry') {
    const selected = selectedRow.entry;
    const invalidDetails = kinds
      .filter((kind) => selected.cells[kind]?.status === 'invalid')
      .map((kind) => `${LOCATION_HEADERS[kind]}（${invalidReasonText(selected.cells[kind]?.reason)}）`);
    const desc = truncateText(selected.skill.description.replace(/\s+/g, ' '), Math.max(8, width - 20));
    detailLines.push(
      theme.muted(`${INDENT}[${selected.skill.group}] `) +
        theme.title(selected.skill.name) +
        (desc ? `  ${theme.muted(desc)}` : ''),
    );
    if (invalidDetails.length > 0) {
      detailLines.push(theme.danger(`${INDENT}无效: ${truncateText(invalidDetails.join('；'), Math.max(8, width - 10))}`));
    }
  } else {
    detailLines.push(theme.muted(`${INDENT}没有匹配的 Skill，按 Esc 清除过滤或按 q 返回。`));
  }
  const footerParts = state.filterActive
    ? FILTER_FOOTER
    : ['↑↓ 移动', 'i/Enter 安装', 'Tab 作用域', '/ 过滤', 'q/Esc 返回'];
  let ordinal = 0;
  const rangeIndex = rows.map((row) => (row.kind === 'entry' ? ++ordinal : null));
  if (rows.length === 0) {
    return renderLayout(
      {
        header,
        top,
        items: [theme.muted(`${INDENT}（无匹配结果）`)],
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
  const parts = [`已安装 ${installed} 个`];
  if (differs > 0) parts.push(`有差异 ${differs} 个`);
  if (invalid > 0) parts.push(`无效 ${invalid} 个`);
  return `共 ${entries.length} 个内置 Skill；${parts.join('，')}`;
}

// ---------------------------------------------------------------------------
// Help / version
// ---------------------------------------------------------------------------

const TUI_SHORTCUTS: string[] = [
  '快捷键:',
  '  ↑/↓ 或 k/j     移动光标（菜单与列表首尾循环）',
  '  Space          勾选 / 取消勾选（组标题整组切换，[*] 锁定项不可修改）',
  '  a / n          全选 / 清空（不影响锁定项）',
  '  /              过滤；输入时不触发快捷键，Esc 退出过滤',
  '  Enter          确认 / 下一步 / 返回',
  '  q / Esc        返回上一级；主菜单退出',
  '  Ctrl+C         取消当前操作并退出（退出码 130）',
  '  Tab            卸载 / 更新 / 查看已安装：切换项目 / 全局',
  '  1-6 / 0        主菜单直达对应功能',
  '  Q              主菜单或结果页退出',
  '安装流程: 作用域 → Skill 选择 → Agent 选择 → 预览 → 冲突处理 → 执行 → 结果',
  '卸载流程: 作用域 → Skill 选择 → 安装位置 → 预览与二次确认 → 冲突处理 → 执行 → 结果',
  '更新流程: 作用域 → 差异 Skill 选择 → 预览 → 执行 → 结果',
  '提示: 非交互或 --json 写操作必须带 --yes 或 --dry-run；非 TTY 缺参时直接报错并给出等价命令。',
  '提示: 安装遇到同名且内容不同的目录时非交互需 --force；无效目标（符号链接、普通文件、缺少可解析 SKILL.md）不会被覆盖。',
  '提示: 用 npx 运行时 `sk update --self` 只显示升级命令；请用 npm/pnpm 全局安装后自行更新。',
  '提示: Windows 请使用 Windows Terminal 或 PowerShell（支持 ANSI）；NO_COLOR=1 或 --no-color 可关闭颜色。',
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
  const header = headerBlock('帮助', [`快捷键、菜单说明与命令示例 · 版本 ${ctx.version}`], width);
  const body = helpBody(ctx);
  return renderLayout(
    {
      header,
      items: body,
      offset: state.cursor,
      footerParts: ['↑↓/k/j 滚动', 'Enter/Q/Esc 返回主菜单'],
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
  lines.push(`${INDENT}CLI 版本: ${ctx.version}`);
  lines.push(`${INDENT}内置快照: ${snapshot.commit}（${snapshot.generatedAt}）`);
  lines.push(`${INDENT}Skill 数量: ${snapshot.skills.length} 个`);
  lines.push(`${INDENT}平台: ${ctx.platform} · Node ${ctx.nodeVersion}`);
  lines.push('');
  lines.push(
    `${INDENT}项目级目录: ${displayPath(resolveLocationDir('agents', ctx.envProject), ctx.envProject)}（根目录: ${ctx.envProject.cwd}）`,
  );
  lines.push(
    `${INDENT}全局级目录: ${displayPath(resolveLocationDir('agents', ctx.envGlobal), ctx.envGlobal)}（根目录: ${ctx.envGlobal.home}）`,
  );
  lines.push(`${INDENT}XDG_CONFIG_HOME: ${xdgConfigHomeOf(ctx.envGlobal)}`);
  lines.push('');
  lines.push(theme.muted(`${INDENT}三个命令别名指向同一入口: sk / skill / skills`));
  return lines;
}

function versionScreen(state: Extract<TuiState, { kind: 'version' }>, ctx: TuiContext): string[] {
  const { width } = measured(ctx);
  void state;
  const header = headerBlock('版本信息', [], width);
  return renderLayout(
    {
      header,
      items: versionBody(ctx),
      offset: 0,
      footerParts: ['Enter/Q/Esc 返回主菜单'],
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
  const title = plan.command === 'install' ? '正在安装…' : plan.command === 'uninstall' ? '正在卸载…' : '正在更新…';
  const header = headerBlock(title, [scopeMeta(plan.scope, ctx), dirsMeta(plan, ctx)], width);
  const entries = state.entries;
  let anchor = entries.findIndex((entry) => entry.state === 'working');
  if (anchor === -1) anchor = entries.findIndex((entry) => entry.state === 'pending');
  if (anchor === -1) anchor = entries.length - 1;
  anchor = Math.max(0, anchor);
  const items = entries.map((entry) => progressLine(entry, colorEnabled, width));
  if (items.length === 0) items.push(theme.muted(`${INDENT}没有需要执行的操作。`));
  const done = entries.filter((entry) => entry.state === 'done' || entry.state === 'failed' || entry.state === 'skipped').length;
  const total = entries.length;
  const current = entries.find((entry) => entry.state === 'working') ?? entries.find((entry) => entry.state === 'pending');
  const barWidth = Math.max(6, Math.min(24, width - 44));
  const filled = total > 0 ? Math.min(barWidth, Math.round((done / total) * barWidth)) : 0;
  const bar = `[${'#'.repeat(filled)}${'.'.repeat(Math.max(0, barWidth - filled))}]`;
  const verb = plan.command === 'install' ? '安装' : plan.command === 'uninstall' ? '卸载' : '更新';
  const progressText = `${verb} [${bar}] ${done}/${total}${current ? `  当前: ${current.item.skill} -> ${current.item.dirDisplay}` : ''}`;
  const top = [`${INDENT}${theme.accent(progressText)}`];
  return renderLayout(
    {
      header,
      top,
      items,
      cursor: anchor,
      footerParts: ['正在执行，请稍候…', 'Ctrl+C 取消并清理'],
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
      return theme.muted(`${base}· ${name} -> ${dir}  （等待）`);
    case 'working': {
      const extra = entry.copyText !== undefined ? `  （${entry.copyText}）` : '';
      return truncateAnsi(`${base}${styled(`… ${name} -> ${dir}  （执行中）${extra}`, 'accent', colorEnabled)}`, width);
    }
    case 'done': {
      const action = entry.result?.action;
      const marker = action === 'installed' ? '+' : action === 'updated' ? '~' : action === 'removed' ? '-' : '=';
      const label = action === 'installed' ? '已安装' : action === 'updated' ? '已更新' : action === 'removed' ? '已删除' : '已完成';
      const style: StyleName = action === 'installed' ? 'success' : action === 'updated' ? 'info' : action === 'removed' ? 'danger' : 'muted';
      return `${base}${theme[style](`${marker} ${name} -> ${dir}  （${label}）`)}`;
    }
    case 'failed': {
      const err = entry.result?.error;
      const summaryText = err ? `[失败] ${err.skill ?? name} -> ${err.path ?? dir}  (${err.code}: ${err.message})` : `失败 ${name} -> ${dir}`;
      return truncateAnsi(`${base}${styled(summaryText, 'danger', colorEnabled)}`, width);
    }
    case 'skipped':
      return theme.muted(`${base}= ${name} -> ${dir}  （已跳过）`);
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
        lines.push(theme.success(`${INDENT}+ ${result.skill} -> ${result.displayPath}  （已安装${overwrite ? '，覆盖' : ''}）`));
        break;
      case 'updated':
        lines.push(theme.info(`${INDENT}~ ${result.skill} -> ${result.displayPath}  （已更新）`));
        break;
      case 'removed':
        lines.push(theme.danger(`${INDENT}- ${result.skill} -> ${result.displayPath}  （已删除）`));
        break;
      case 'skipped': {
        let label = '跳过';
        if (result.reason === 'conflict-skipped') label = '已跳过冲突';
        else if (result.reason === 'already-current') label = '已是最新，跳过';
        else if (result.reason === 'preflight-aborted') label = '预检失败，未执行';
        else if (result.reason === 'dry-run') label = '将执行';
        lines.push(theme.muted(`${INDENT}= ${result.skill} -> ${result.displayPath}  （${label}）`));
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
          const label = result.action === 'conflict' ? '[冲突]' : '[失败]';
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
    lines.push(theme.muted(`${INDENT}没有执行任何操作。`));
  }

  const summary = summarizeResults(report.results);
  const success = summary.installed + summary.updated + summary.removed;
  lines.push('');
  const parts = [`成功 ${success}`, `跳过 ${summary.skipped}`, `失败 ${summary.failed}`];
  if (summary.conflict > 0) parts.push(`冲突 ${summary.conflict}`);
  const summaryText = `${INDENT}摘要: ${parts.join('  ')}`;
  lines.push(
    summary.failed > 0 || summary.conflict > 0
      ? `${INDENT}摘要: ${parts.map((part, index) => (index === 0 ? theme.success(part) : index === 2 && summary.failed > 0 ? theme.danger(part) : part)).join('  ')}`
      : theme.success(summaryText),
  );
  for (const stat of directoryStats(report)) {
    const statParts = [`成功 ${stat.success}`, `跳过 ${stat.skipped}`, `失败 ${stat.failed}`];
    if (stat.conflict > 0) statParts.push(`冲突 ${stat.conflict}`);
    lines.push(theme.muted(`${INDENT}目录 ${stat.dir}: ${statParts.join('，')}`));
  }
  return lines.map((line) => truncateAnsi(line, Math.max(1, width)));
}

function resultTitle(command: ExecutionReport['command'], exitCode: number): string {
  const base = command === 'install' ? '安装完成' : command === 'uninstall' ? '卸载完成' : '更新完成';
  return exitCode === 0 ? base : `${base}（存在失败或冲突）`;
}

function resultScreen(state: Extract<TuiState, { kind: 'result' }>, ctx: TuiContext, colorEnabled: boolean): string[] {
  const { width } = measured(ctx);
  const report = state.report;
  const header = headerBlock(resultTitle(report.command, report.exitCode), [`作用域: ${scopeLabel(report.scope)}`], width);
  const body = resultBody(report, colorEnabled, width);
  const footerParts = ctx.singleFlow
    ? ['↑↓/k/j 滚动', 'Enter/Q/Esc 退出']
    : ['↑↓/k/j 滚动', 'Enter 返回主菜单', 'Q/Esc 退出'];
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
    ? ['↑↓/k/j 滚动', 'Enter/Q/Esc 退出']
    : ['↑↓/k/j 滚动', 'Enter 返回主菜单', 'Q/Esc 退出'];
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
      `  终端宽度不足（当前 ${ctx.columns} 列）`,
      '  请将终端放大到至少 40 列后继续操作；按 q 或 Esc 退出。',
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
