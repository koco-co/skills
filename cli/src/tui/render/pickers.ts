import {
  AGENT_MAP,
  displayPath,
  isAgentDetected,
  locationImpact,
  resolveLocationDir,
  xdgConfigHomeOf,
} from '../../agents.js';
import { scopeLabel } from '../../output.js';
import { diffSummaryText, invalidReasonText } from '../../status.js';
import { theme } from '../../style.js';
import type { ListRow, LocationKind, Scope } from '../../types.js';
import {
  LOCATION_LABELS,
  SCOPE_LABELS,
  envForScope,
  isAgentChecked,
  isAgentLocked,
  isSkillCompatible,
  platformTag,
  uninstallChoices,
  uninstallLocationKinds,
  updateChoices,
  visibleAgents,
  visibleInstallSkillRows,
  visibleListEntries,
  visibleListRows,
  visibleUninstallChoices,
  visibleUpdateChoices,
  type ListEntry,
  type TuiContext,
  type TuiState,
} from '../state.js';
import { displayWidth, padRight, truncateAnsi, truncateText, wrapDisplayText } from '../text.js';
import {
  AGENT_NOTES,
  FILTER_FOOTER,
  INDENT,
  MAX_SKILL_DESC_WIDTH,
  detailDrawerLines,
  filterLine,
  headerBlock,
  hr,
  isSingleFlowEntry,
  measured,
  renderLayout,
  scopeMeta,
  shortLocationLabel,
  styled,
  windowStart,
  type StyleName,
} from './layout.js';

export function scopeScreen(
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

export function installSkillsScreen(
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

export function installAgentsScreen(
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

export function uninstallSkillsScreen(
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

export function uninstallLocationsScreen(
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


export function updateSkillsScreen(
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

export function listScreen(state: Extract<TuiState, { kind: 'list' }>, ctx: TuiContext): string[] {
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
