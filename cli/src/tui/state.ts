/**
 * Pure TUI state machine. Every flow follows the documented steps:
 * scope -> selection -> preview -> conflict handling -> execute -> result.
 * Filesystem inspection happens synchronously while building plans; the
 * asynchronous execution is delegated to the app through intents.
 */

import {
  AGENT_DISPLAY_ORDER,
  AGENT_MAP,
  ALL_LOCATION_KINDS,
  canonicalKinds,
  isAgentDetected,
  locationAgent,
  locationImpact,
  type ScopeEnv,
} from '../agents.js';
import { EXIT, errorInfoFromUnknown } from '../errors.js';
import { buildInstallPlan, buildUninstallPlan, buildUpdatePlan } from '../plan.js';
import {
  buildListRows,
  diffSummaryText,
  invalidReasonText,
  summarizeSkillStatus,
  type SkillStatusSummary,
} from '../status.js';
import type { ExecutionReport } from '../executor.js';
import type {
  AgentId,
  DiffCounts,
  InvalidReason,
  ListRow,
  LocationKind,
  Plan,
  PlanItem,
  ResultItem,
  Scope,
  Snapshot,
  SnapshotSkill,
  TargetStatus,
} from '../types.js';
import type { KeyEvent } from './keys.js';

export const MAIN_MENU_ACTIONS = ['install', 'uninstall', 'update', 'list', 'help', 'version', 'quit'] as const;
export type MainMenuAction = (typeof MAIN_MENU_ACTIONS)[number];
export const MAIN_MENU_DIGITS: Readonly<Record<string, number>> = {
  '1': 0,
  '2': 1,
  '3': 2,
  '4': 3,
  '5': 4,
  '6': 5,
  '0': 6,
};

/** Human readable directory labels used by scope and location pickers. */
export const LOCATION_LABELS: Readonly<Record<LocationKind, string>> = {
  agents: '.agents/skills',
  claude: '.claude/skills',
  cursor: '.cursor/skills',
  gemini: '.gemini/skills',
  opencode: '.opencode/skills',
};

export const SCOPE_LABELS: Readonly<Record<Scope, string>> = {
  project: 'project',
  global: 'global',
};

export interface TuiContext {
  snapshot: Snapshot;
  envProject: ScopeEnv;
  envGlobal: ScopeEnv;
  version: string;
  cliName: string;
  nodeVersion: string;
  platform: NodeJS.Platform;
  columns: number;
  rows: number;
  singleFlow?: boolean;
  /** Initial screen kind when running in singleFlow mode (used to show Cancel instead of Back). */
  entryKind?: TuiState['kind'];
}

export type ConflictChoice = 'skip' | 'overwrite' | 'overwrite-all' | 'skip-all' | 'cancel';

export interface ProgressEntry {
  item: PlanItem;
  state: 'pending' | 'working' | 'done' | 'failed' | 'skipped';
  result?: ResultItem;
  /** Transient copy progress label shown while a skill is being written. */
  copyText?: string;
}

export type TuiState =
  | { kind: 'main'; cursor: number }
  | { kind: 'install-scope'; cursor: number; resumeSkills?: string[]; resumeClaudeSelected?: boolean }
  | {
      kind: 'install-skills';
      scope: Scope;
      cursor: number;
      selected: string[];
      filterText: string;
      filterActive: boolean;
      detailOpen?: boolean;
      hint?: string;
      agentCursor: number;
      claudeSelected: boolean;
      agentFilterText: string;
      agentFilterActive: boolean;
    }
  | {
      kind: 'install-agents';
      scope: Scope;
      cursor: number;
      claudeSelected: boolean;
      filterText: string;
      filterActive: boolean;
      hint?: string;
      selectedSkills: string[];
      skillCursor: number;
      skillFilterText: string;
      skillFilterActive: boolean;
      backToList?: ListState;
    }
  | {
      kind: 'install-preview';
      plan: Plan;
      cursor: number;
      verbose: boolean;
      skillCursor: number;
      skillSelected: string[];
      skillFilterText: string;
      skillFilterActive: boolean;
      agentCursor: number;
      claudeSelected: boolean;
      agentFilterText: string;
      agentFilterActive: boolean;
    }
  | { kind: 'install-conflict'; plan: Plan; conflictIndex: number; cursor: number; back: InstallPreviewState }
  | { kind: 'uninstall-scope'; cursor: number; resumeSkills?: string[] }
  | {
      kind: 'uninstall-skills';
      scope: Scope;
      cursor: number;
      selected: string[];
      filterText: string;
      filterActive: boolean;
      detailOpen?: boolean;
      hint?: string;
    }
  | {
      kind: 'uninstall-locations';
      scope: Scope;
      cursor: number;
      selectedKinds: LocationKind[];
      skillNames: string[];
      backSkillCursor: number;
      backSkillFilterText: string;
      backSkillFilterActive: boolean;
      hint?: string;
    }
  | {
      kind: 'uninstall-preview';
      plan: Plan;
      cursor: number;
      selectedKinds: LocationKind[];
      skillNames: string[];
      backSkillCursor: number;
      backSkillFilterText: string;
      backSkillFilterActive: boolean;
    }
  | { kind: 'uninstall-conflict'; plan: Plan; conflictIndex: number; cursor: number; back: UninstallPreviewState }
  | { kind: 'uninstall-extra'; plan: Plan; cursor: number; back: UninstallPreviewState }
  | { kind: 'update-scope'; cursor: number; resumeSkills?: string[] }
  | {
      kind: 'update-skills';
      scope: Scope;
      cursor: number;
      selected: string[];
      filterText: string;
      filterActive: boolean;
      detailOpen?: boolean;
      hint?: string;
    }
  | {
      kind: 'update-preview';
      plan: Plan;
      cursor: number;
      verbose: boolean;
      skillSelected: string[];
      skillCursor: number;
      skillFilterText: string;
      skillFilterActive: boolean;
    }
  | {
      kind: 'list';
      scope: Scope;
      cursor: number;
      filterText: string;
      filterActive: boolean;
      detailOpen?: boolean;
    }
  | { kind: 'help'; cursor: number }
  | { kind: 'version' }
  | { kind: 'progress'; plan: Plan; entries: ProgressEntry[] }
  | { kind: 'result'; report: ExecutionReport; cursor: number }
  | { kind: 'notice'; title: string; lines: string[]; cursor: number; exitCode: number };

export type ListState = Extract<TuiState, { kind: 'list' }>;
export type InstallPreviewState = Extract<TuiState, { kind: 'install-preview' }>;
export type UninstallPreviewState = Extract<TuiState, { kind: 'uninstall-preview' }>;

export type TuiIntent =
  | { type: 'exit'; code: number }
  | { type: 'execute'; plan: Plan }
  | { type: 'abort' };

export interface TuiTransition {
  state: TuiState;
  intent?: TuiIntent;
}

// ---------------------------------------------------------------------------
// Scope, platform and agent helpers
// ---------------------------------------------------------------------------

export function envForScope(ctx: TuiContext, scope: Scope): ScopeEnv {
  return scope === 'project' ? ctx.envProject : ctx.envGlobal;
}

export function otherScope(scope: Scope): Scope {
  return scope === 'project' ? 'global' : 'project';
}

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
};

/** Whether a skill's declared platform restriction allows the current OS. */
export function isSkillCompatible(skill: SnapshotSkill, platform: NodeJS.Platform): boolean {
  const platforms = skill.platforms ?? [];
  if (platforms.length === 0) return true;
  return platforms.includes(platform);
}

/** Label shown next to skills that cannot run on the current platform. */
export function platformTag(skill: SnapshotSkill, platform: NodeJS.Platform): string {
  if (isSkillCompatible(skill, platform)) return '';
  const labels = (skill.platforms ?? []).map((id) => PLATFORM_LABELS[id] ?? id);
  return labels.length > 0 ? `[${labels.join('/')} only]` : '';
}

/** Default skill selection for the install picker: all platform-compatible skills. */
export function defaultInstallSelection(ctx: TuiContext): string[] {
  return ctx.snapshot.skills
    .filter((skill) => isSkillCompatible(skill, ctx.platform))
    .map((skill) => skill.name);
}

/** Snapshot order for a set of selected skill names. */
function orderedSelection(ctx: TuiContext, selected: readonly string[]): string[] {
  const set = new Set(selected);
  return ctx.snapshot.skills.filter((skill) => set.has(skill.name)).map((skill) => skill.name);
}

export function visibleAgents(filterText: string): AgentId[] {
  const q = filterText.trim().toLowerCase();
  if (q === '') return [...AGENT_DISPLAY_ORDER];
  return AGENT_DISPLAY_ORDER.filter((id) => {
    const label = AGENT_MAP.get(id)?.label ?? '';
    return id.toLowerCase().includes(q) || label.toLowerCase().includes(q);
  });
}

/** Whether an agent row is locked in the install agent picker. */
export function isAgentLocked(agentId: AgentId): boolean {
  return agentId !== 'claude';
}

/** Whether an agent row appears checked (locked universal/compat rows are effectively on). */
export function isAgentChecked(
  state: Extract<TuiState, { kind: 'install-agents' }>,
  agentId: AgentId,
): boolean {
  if (agentId === 'claude') return state.claudeSelected;
  return true;
}

/** Build the agent ids for an install plan from the agent picker state. */
export function selectedAgentIds(claudeSelected: boolean): AgentId[] {
  return claudeSelected ? ['universal', 'claude'] : ['universal'];
}

// ---------------------------------------------------------------------------
// Install skill picker rows (grouped)
// ---------------------------------------------------------------------------

export type SkillPickerRow =
  | { kind: 'group'; group: string; skills: SnapshotSkill[] }
  | { kind: 'skill'; skill: SnapshotSkill; group: string };

export function groupedSkillRows(skills: readonly SnapshotSkill[], filterText: string): SkillPickerRow[] {
  const q = filterText.trim().toLowerCase();
  const rows: SkillPickerRow[] = [];
  let current: Extract<SkillPickerRow, { kind: 'group' }> | null = null;
  for (const skill of skills) {
    const matches =
      q === '' ||
      skill.name.toLowerCase().includes(q) ||
      skill.group.toLowerCase().includes(q) ||
      (skill.description ?? '').toLowerCase().includes(q);
    if (!matches) continue;
    if (!current || current.group !== skill.group) {
      current = { kind: 'group', group: skill.group, skills: [] };
      rows.push(current);
    }
    current.skills.push(skill);
    rows.push({ kind: 'skill', skill, group: skill.group });
  }
  return rows;
}

export function visibleInstallSkillRows(
  state: Extract<TuiState, { kind: 'install-skills' }>,
  ctx: TuiContext,
): SkillPickerRow[] {
  return groupedSkillRows(ctx.snapshot.skills, state.filterText);
}

// ---------------------------------------------------------------------------
// Uninstall / update / list derived data
// ---------------------------------------------------------------------------

export interface ListEntry {
  skill: SnapshotSkill;
  cells: Partial<Record<LocationKind, { status: TargetStatus; counts?: DiffCounts; reason?: InvalidReason }>>;
  summary: SkillStatusSummary;
}

export type ListPickerRow =
  | { kind: 'group'; group: string; entries: ListEntry[] }
  | { kind: 'entry'; entry: ListEntry; group: string };

/** Build the per-skill table rows for the installed view of a scope. */
export function buildListEntries(snapshot: Snapshot, env: ScopeEnv): ListEntry[] {
  const rows = buildListRows(snapshot, env, ALL_LOCATION_KINDS);
  const bySkill = new Map<string, ListRow[]>();
  for (const row of rows) {
    const list = bySkill.get(row.skill);
    if (list) list.push(row);
    else bySkill.set(row.skill, [row]);
  }
  return snapshot.skills.map((skill) => {
    const skillRows = bySkill.get(skill.name) ?? [];
    const cells: ListEntry['cells'] = {};
    for (const row of skillRows) {
      cells[row.locationKind] = { status: row.status, counts: row.counts, reason: row.reason };
    }
    return { skill, cells, summary: summarizeSkillStatus(skillRows) };
  });
}

export function groupedListRows(entries: readonly ListEntry[]): ListPickerRow[] {
  const rows: ListPickerRow[] = [];
  let current: Extract<ListPickerRow, { kind: 'group' }> | null = null;
  for (const entry of entries) {
    const group = entry.skill.group;
    if (!current || current.group !== group) {
      current = { kind: 'group', group, entries: [] };
      rows.push(current);
    }
    current.entries.push(entry);
    rows.push({ kind: 'entry', entry, group });
  }
  return rows;
}

export function visibleListRows(
  state: Extract<TuiState, { kind: 'list' }>,
  ctx: TuiContext,
): ListPickerRow[] {
  return groupedListRows(visibleListEntries(state, ctx));
}

export function filterEntries(entries: readonly ListEntry[], filterText: string): ListEntry[] {
  const q = filterText.trim().toLowerCase();
  if (q === '') return [...entries];
  return entries.filter((entry) => {
    const s = entry.skill;
    return (
      s.name.toLowerCase().includes(q) ||
      s.group.toLowerCase().includes(q) ||
      (s.description ?? '').toLowerCase().includes(q)
    );
  });
}

export function visibleListEntries(
  state: Extract<TuiState, { kind: 'list' }>,
  ctx: TuiContext,
): ListEntry[] {
  const env = envForScope(ctx, state.scope);
  return filterEntries(buildListEntries(ctx.snapshot, env), state.filterText);
}

export interface UninstallChoice {
  skill: SnapshotSkill;
  rows: ListRow[];
  /** Kinds holding a removable (valid) copy for this skill. */
  installedKinds: LocationKind[];
}

/**
 * Skills that have at least one removable (valid) copy in the given scope.
 * Invalid or foreign directories are not treated as installed skills; they
 * can never be removed and would only surface as conflicts.
 */
export function uninstallChoices(ctx: TuiContext, scope: Scope): UninstallChoice[] {
  const env = envForScope(ctx, scope);
  const rows = buildListRows(ctx.snapshot, env, ALL_LOCATION_KINDS);
  const bySkill = new Map<string, ListRow[]>();
  for (const row of rows) {
    const list = bySkill.get(row.skill);
    if (list) list.push(row);
    else bySkill.set(row.skill, [row]);
  }
  const choices: UninstallChoice[] = [];
  for (const skill of ctx.snapshot.skills) {
    const skillRows = bySkill.get(skill.name) ?? [];
    const removable = skillRows.filter(
      (row) => (row.status === 'same' || row.status === 'differs') && row.skillName === skill.name,
    );
    if (removable.length > 0) {
      choices.push({
        skill,
        rows: skillRows,
        installedKinds: canonicalKinds(removable.map((row) => row.locationKind)),
      });
    }
  }
  return choices.sort((a, b) => a.skill.name.localeCompare(b.skill.name));
}

export function filterUninstallChoices(choices: readonly UninstallChoice[], filterText: string): UninstallChoice[] {
  const q = filterText.trim().toLowerCase();
  if (q === '') return [...choices];
  return choices.filter((choice) => {
    const s = choice.skill;
    return (
      s.name.toLowerCase().includes(q) ||
      s.group.toLowerCase().includes(q) ||
      (s.description ?? '').toLowerCase().includes(q)
    );
  });
}

export function visibleUninstallChoices(
  state: Extract<TuiState, { kind: 'uninstall-skills' }>,
  ctx: TuiContext,
): UninstallChoice[] {
  return filterUninstallChoices(uninstallChoices(ctx, state.scope), state.filterText);
}

/** Canonical list of locations holding removable copies of the selected skills. */
export function uninstallLocationKinds(
  ctx: TuiContext,
  scope: Scope,
  skillNames: readonly string[],
): LocationKind[] {
  const env = envForScope(ctx, scope);
  const rows = buildListRows(ctx.snapshot, env, ALL_LOCATION_KINDS);
  const wanted = new Set(skillNames);
  const set = new Set<LocationKind>();
  for (const row of rows) {
    if (!wanted.has(row.skill)) continue;
    if ((row.status === 'same' || row.status === 'differs') && row.skillName === row.skill) {
      set.add(row.locationKind);
    }
  }
  return canonicalKinds(set);
}

export interface UpdateChoice {
  skill: SnapshotSkill;
  rows: ListRow[];
  /** Locations where the installed copy differs from the snapshot. */
  dirs: LocationKind[];
  counts: DiffCounts;
}

/** Installed skills with at least one differing copy in the given scope. */
export function updateChoices(ctx: TuiContext, scope: Scope): UpdateChoice[] {
  const env = envForScope(ctx, scope);
  const rows = buildListRows(ctx.snapshot, env, ALL_LOCATION_KINDS);
  const bySkill = new Map<string, ListRow[]>();
  for (const row of rows) {
    const list = bySkill.get(row.skill);
    if (list) list.push(row);
    else bySkill.set(row.skill, [row]);
  }
  const choices: UpdateChoice[] = [];
  for (const skill of ctx.snapshot.skills) {
    const skillRows = bySkill.get(skill.name) ?? [];
    const diffRows = skillRows.filter((row) => row.status === 'differs' && row.skillName === skill.name);
    if (diffRows.length === 0) continue;
    const counts: DiffCounts = { added: 0, modified: 0, removed: 0 };
    for (const row of diffRows) {
      if (row.counts) {
        counts.added += row.counts.added;
        counts.modified += row.counts.modified;
        counts.removed += row.counts.removed;
      }
    }
    choices.push({
      skill,
      rows: skillRows,
      dirs: canonicalKinds(diffRows.map((row) => row.locationKind)),
      counts,
    });
  }
  return choices.sort((a, b) => a.skill.name.localeCompare(b.skill.name));
}

export function visibleUpdateChoices(
  state: Extract<TuiState, { kind: 'update-skills' }>,
  ctx: TuiContext,
): UpdateChoice[] {
  const q = state.filterText.trim().toLowerCase();
  const all = updateChoices(ctx, state.scope);
  if (q === '') return all;
  return all.filter((choice) => {
    const s = choice.skill;
    return (
      s.name.toLowerCase().includes(q) ||
      s.group.toLowerCase().includes(q) ||
      (s.description ?? '').toLowerCase().includes(q)
    );
  });
}

// ---------------------------------------------------------------------------
// Conflict helpers
// ---------------------------------------------------------------------------

/** Options shown for a conflict item. Invalid targets are never overwritable. */
export function conflictOptionsFor(item: PlanItem): Array<{ value: ConflictChoice; label: string }> {
  const overwritable = item.status === 'differs' && item.conflictCode === 'E_CONFLICT';
  if (overwritable) {
    return [
      { value: 'skip', label: 'Skip this item' },
      { value: 'overwrite', label: 'Overwrite this item' },
      { value: 'overwrite-all', label: 'Overwrite all conflicts' },
      { value: 'skip-all', label: 'Skip all conflicts' },
      { value: 'cancel', label: 'Cancel install' },
    ];
  }
  return [
    { value: 'skip', label: 'Skip this item' },
    { value: 'skip-all', label: 'Skip all conflicts' },
    { value: 'cancel', label: 'Cancel install' },
  ];
}

export function uninstallConflictOptions(): Array<{ value: ConflictChoice; label: string }> {
  return [
    { value: 'skip', label: 'Skip this item' },
    { value: 'skip-all', label: 'Skip all conflicts' },
    { value: 'cancel', label: 'Cancel uninstall' },
  ];
}

export function nextConflictIndex(plan: Plan, from: number): number {
  for (let i = Math.max(0, from); i < plan.items.length; i += 1) {
    if (plan.items[i]?.action === 'conflict') return i;
  }
  return -1;
}

export function markSkipped(item: PlanItem): void {
  item.action = 'skip';
  item.overwrite = false;
  item.skippedConflict = true;
  item.skipReason = 'conflict-skipped';
}

/** Apply an interactive conflict decision to the plan in place. */
export function applyConflictChoice(plan: Plan, index: number, choice: ConflictChoice): void {
  const item = plan.items[index];
  if (!item || choice === 'cancel') return;
  if (choice === 'skip') {
    markSkipped(item);
    return;
  }
  if (choice === 'overwrite') {
    if (item.action === 'conflict' && item.status === 'differs' && item.conflictCode === 'E_CONFLICT') {
      item.action = 'install';
      item.overwrite = true;
    }
    return;
  }
  if (choice === 'skip-all') {
    for (let i = index; i < plan.items.length; i += 1) {
      const it = plan.items[i];
      if (it && it.action === 'conflict') markSkipped(it);
    }
    return;
  }
  // overwrite-all: only overwrite conflicts that are safe to overwrite (differs).
  for (let i = index; i < plan.items.length; i += 1) {
    const it = plan.items[i];
    if (!it || it.action !== 'conflict') continue;
    if (it.status === 'differs' && it.conflictCode === 'E_CONFLICT') {
      it.action = 'install';
      it.overwrite = true;
    }
  }
}

export function buildProgressEntries(plan: Plan): ProgressEntry[] {
  const entries: ProgressEntry[] = [];
  for (const item of plan.items) {
    if (item.action !== 'install' && item.action !== 'update' && item.action !== 'remove') continue;
    entries.push({ item, state: 'pending' });
  }
  return entries;
}

export function initialTuiState(): TuiState {
  return { kind: 'main', cursor: 0 };
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

function wrap(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

function clamp(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(index, 0), count - 1);
}

function moveScroll(index: number, delta: number, count: number): number {
  return clamp(index + delta, count);
}

function noticeState(title: string, lines: string[], exitCode = 0): TuiState {
  return { kind: 'notice', title, lines, cursor: 0, exitCode };
}

function noticeFromError(err: unknown): TuiState {
  const info = errorInfoFromUnknown(err, { code: 'E_INTERNAL' });
  return noticeState('Cannot continue', [`[failed] ${info.code}: ${info.message}`], 0);
}

function enterMain(): TuiTransition {
  return { state: { kind: 'main', cursor: 0 } };
}

function exitIntent(code: number): TuiTransition {
  return { state: { kind: 'main', cursor: 0 }, intent: { type: 'exit', code } };
}

type FilterableState = { cursor: number; filterText: string; filterActive: boolean; hint?: string };

/**
 * Handle a key while the filter input is active. Only text editing keys act;
 * every other key is swallowed so typing never triggers shortcuts.
 */
function reduceFilterInput<S extends FilterableState>(
  state: S,
  key: KeyEvent,
  visibleCount: () => number,
): S {
  if (key.name === 'char' && key.ch !== undefined) {
    return { ...state, filterText: state.filterText + key.ch, cursor: 0, hint: undefined };
  }
  if (key.name === 'space') {
    return { ...state, filterText: `${state.filterText} `, cursor: 0, hint: undefined };
  }
  if (key.name === 'backspace') {
    const chars = [...state.filterText];
    chars.pop();
    return { ...state, filterText: chars.join(''), cursor: 0, hint: undefined };
  }
  if (key.name === 'enter') {
    return { ...state, filterActive: false, cursor: clamp(state.cursor, visibleCount()), hint: undefined };
  }
  if (key.name === 'escape') {
    return { ...state, filterActive: false, filterText: '', cursor: 0, hint: undefined };
  }
  // Swallow everything else while typing in the filter.
  return state;
}

// ---------------------------------------------------------------------------
// Plan builders used by the reducer
// ---------------------------------------------------------------------------

export function installPreviewFor(
  ctx: TuiContext,
  scope: Scope,
  skillNames: readonly string[],
  claudeSelected: boolean,
): Plan {
  const env = envForScope(ctx, scope);
  return buildInstallPlan({
    snapshot: ctx.snapshot,
    env,
    interactive: true,
    agentIds: selectedAgentIds(claudeSelected),
    skillNames: orderedSelection(ctx, skillNames),
  });
}

export function uninstallPreviewFor(
  ctx: TuiContext,
  scope: Scope,
  skillNames: readonly string[],
  locationKinds: readonly LocationKind[],
): Plan {
  const env = envForScope(ctx, scope);
  return buildUninstallPlan({
    snapshot: ctx.snapshot,
    env,
    interactive: true,
    agentIds: null,
    skillNames: orderedSelection(ctx, skillNames),
    locationKinds,
  });
}

export function updatePreviewFor(ctx: TuiContext, scope: Scope, skillNames: readonly string[]): Plan {
  const env = envForScope(ctx, scope);
  return buildUpdatePlan({
    snapshot: ctx.snapshot,
    env,
    interactive: true,
    agentIds: null,
    skillNames: orderedSelection(ctx, skillNames),
  });
}

// ---------------------------------------------------------------------------
// Scope entry screens
// ---------------------------------------------------------------------------

function activateMain(action: MainMenuAction, _ctx: TuiContext): TuiTransition {
  switch (action) {
    case 'install':
      return { state: { kind: 'install-scope', cursor: 0 } };
    case 'uninstall':
      return { state: { kind: 'uninstall-scope', cursor: 0 } };
    case 'update':
      return { state: { kind: 'update-scope', cursor: 0 } };
    case 'list':
      return {
        state: { kind: 'list', scope: 'project', cursor: 0, filterText: '', filterActive: false, detailOpen: false },
      };
    case 'help':
      return { state: { kind: 'help', cursor: 0 } };
    case 'version':
      return { state: { kind: 'version' } };
    case 'quit':
      return exitIntent(EXIT.OK);
  }
}

function reduceScopeCursor(state: { cursor: number }, key: KeyEvent): number | null {
  if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) return wrap(state.cursor, -1, 2);
  if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) return wrap(state.cursor, 1, 2);
  return null;
}

function enterInstallScope(state: Extract<TuiState, { kind: 'install-scope' }>, ctx: TuiContext): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const env = envForScope(ctx, scope);
  const resumeSelected = state.resumeSkills ? orderedSelection(ctx, state.resumeSkills) : [];
  const selected = resumeSelected.length > 0 ? resumeSelected : defaultInstallSelection(ctx);
  const claudeSelected =
    state.resumeClaudeSelected ?? isAgentDetected('claude', env);
  return {
    state: {
      kind: 'install-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
      detailOpen: false,
      agentCursor: 0,
      claudeSelected,
      agentFilterText: '',
      agentFilterActive: false,
    },
  };
}

function enterUninstallScope(
  state: Extract<TuiState, { kind: 'uninstall-scope' }>,
  ctx: TuiContext,
): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const choices = uninstallChoices(ctx, scope);
  const validResume = (state.resumeSkills ?? []).filter((name) => choices.some((c) => c.skill.name === name));
  const selected =
    validResume.length > 0 ? validResume : choices.length > 0 ? [choices[0]!.skill.name] : [];
  return {
    state: {
      kind: 'uninstall-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
    },
  };
}

function enterUpdateScope(state: Extract<TuiState, { kind: 'update-scope' }>, ctx: TuiContext): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const choices = updateChoices(ctx, scope);
  if (choices.length === 0) {
    const scopeText = scope === 'project' ? 'project' : 'global';
    return {
      state: noticeState('Update skills', [
        `All installed skills in ${scopeText} scope match the built-in snapshot.`,
        '',
        'To get newer content, run: sk update --self',
      ]),
    };
  }
  const validResume = (state.resumeSkills ?? []).filter((name) => choices.some((c) => c.skill.name === name));
  const selected =
    validResume.length > 0 ? validResume : choices.map((choice) => choice.skill.name);
  return {
    state: {
      kind: 'update-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export function reduceTui(state: TuiState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  // Ctrl+C always interrupts; during execution the app aborts and cleans up.
  if (key.name === 'ctrl-c') {
    if (state.kind === 'progress') return { state, intent: { type: 'abort' } };
    return { state, intent: { type: 'exit', code: EXIT.INTERRUPTED } };
  }

  switch (state.kind) {
    case 'main': {
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, MAIN_MENU_ACTIONS.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, MAIN_MENU_ACTIONS.length) } };
      }
      if (key.name === 'char' && key.ch !== undefined) {
        if (key.ch === 'q' || key.ch === 'Q') return exitIntent(EXIT.OK);
        const digitIndex = MAIN_MENU_DIGITS[key.ch];
        if (digitIndex !== undefined) return activateMain(MAIN_MENU_ACTIONS[digitIndex]!, ctx);
        return { state };
      }
      if (key.name === 'escape') return exitIntent(EXIT.OK);
      if (key.name === 'enter' || key.name === 'space') {
        const action = MAIN_MENU_ACTIONS[state.cursor] ?? 'quit';
        return activateMain(action, ctx);
      }
      return { state };
    }

    case 'install-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterInstallScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'install-skills': {
      const rows = visibleInstallSkillRows(state, ctx);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        const filtered = reduceFilterInput(state, key, () => visibleInstallSkillRows(state, ctx).length);
        return { state: filtered };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, rows.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, rows.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...base, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        if (key.name === 'escape' && state.detailOpen) {
          return { state: { ...base, detailOpen: false } };
        }
        if (key.name === 'escape' && state.filterText !== '') {
          return { state: { ...base, filterText: '', cursor: 0 } };
        }
        return {
          state: {
            kind: 'install-scope',
            cursor: state.scope === 'global' ? 1 : 0,
            resumeSkills: state.selected,
            resumeClaudeSelected: state.claudeSelected,
          },
        };
      }
      if (key.name === 'space') {
        const row = rows[state.cursor];
        if (!row) return { state: base };
        const selected = new Set(state.selected);
        if (row.kind === 'group') {
          const allSelected = row.skills.every((skill) => selected.has(skill.name));
          for (const skill of row.skills) {
            if (allSelected) selected.delete(skill.name);
            else selected.add(skill.name);
          }
        } else if (selected.has(row.skill.name)) {
          selected.delete(row.skill.name);
        } else {
          selected.add(row.skill.name);
        }
        return { state: { ...base, selected: orderedSelection(ctx, [...selected]) } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const selected = new Set(state.selected);
        for (const row of rows) if (row.kind === 'skill') selected.add(row.skill.name);
        return { state: { ...base, selected: orderedSelection(ctx, [...selected]) } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const visibleNames = new Set(rows.filter((r) => r.kind === 'skill').map((r) => r.skill.name));
        return { state: { ...base, selected: state.selected.filter((name) => !visibleNames.has(name)) } };
      }
      if (key.name === 'enter') {
        if (state.selected.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        const agents = visibleAgents(state.agentFilterText);
        return {
          state: {
            kind: 'install-agents',
            scope: state.scope,
            cursor: clamp(state.agentCursor, agents.length),
            claudeSelected: state.claudeSelected,
            filterText: state.agentFilterText,
            filterActive: state.agentFilterActive,
            selectedSkills: state.selected,
            skillCursor: state.cursor,
            skillFilterText: state.filterText,
            skillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'install-agents': {
      const visible = visibleAgents(state.filterText);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        const filtered = reduceFilterInput(state, key, () => visibleAgents(state.filterText).length);
        return { state: filtered };
      }
      const backToSkills = (): TuiTransition => {
        if (state.backToList) return { state: state.backToList };
        return {
          state: {
            kind: 'install-skills',
            scope: state.scope,
            cursor: state.skillCursor,
            selected: state.selectedSkills,
            filterText: state.skillFilterText,
            filterActive: state.skillFilterActive,
            agentCursor: state.cursor,
            claudeSelected: state.claudeSelected,
            agentFilterText: state.filterText,
            agentFilterActive: state.filterActive,
          },
        };
      };
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, visible.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, visible.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'escape') {
        if (state.filterText !== '') return { state: { ...base, filterText: '', cursor: 0 } };
        return backToSkills();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return backToSkills();
      if (key.name === 'space') {
        const target = visible[state.cursor];
        if (target === undefined || isAgentLocked(target)) return { state: base };
        return { state: { ...base, claudeSelected: !state.claudeSelected } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const canSelectClaude = visible.includes('claude');
        return { state: { ...base, claudeSelected: canSelectClaude ? true : state.claudeSelected } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const claudeVisible = visible.includes('claude');
        return { state: { ...base, claudeSelected: claudeVisible ? false : state.claudeSelected } };
      }
      if (key.name === 'enter') {
        let plan: Plan;
        try {
          plan = installPreviewFor(ctx, state.scope, state.selectedSkills, state.claudeSelected);
        } catch (err) {
          return { state: noticeFromError(err) };
        }
        return {
          state: {
            kind: 'install-preview',
            plan,
            cursor: 0,
            verbose: true,
            skillCursor: state.skillCursor,
            skillSelected: state.selectedSkills,
            skillFilterText: state.skillFilterText,
            skillFilterActive: state.skillFilterActive,
            agentCursor: state.cursor,
            claudeSelected: state.claudeSelected,
            agentFilterText: state.filterText,
            agentFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'install-preview': {
      const count = state.plan.items.length;
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: moveScroll(state.cursor, -8, count) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: moveScroll(state.cursor, 8, count) } };
      if (key.name === 'char' && (key.ch === 'v' || key.ch === 'V')) {
        return { state: { ...state, verbose: !state.verbose } };
      }
      const backToAgents = (): TuiTransition => {
        const agents = visibleAgents(state.agentFilterText);
        return {
          state: {
            kind: 'install-agents',
            scope: state.plan.scope,
            cursor: clamp(state.agentCursor, agents.length),
            claudeSelected: state.claudeSelected,
            filterText: state.agentFilterText,
            filterActive: state.agentFilterActive,
            selectedSkills: state.skillSelected,
            skillCursor: state.skillCursor,
            skillFilterText: state.skillFilterText,
            skillFilterActive: state.skillFilterActive,
          },
        };
      };
      if (key.name === 'enter' || key.name === 'escape') return backToAgents();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToAgents();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        const conflict = nextConflictIndex(state.plan, 0);
        if (conflict !== -1) {
          return { state: { kind: 'install-conflict', plan: state.plan, conflictIndex: conflict, cursor: 0, back: state } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'install-conflict': {
      const item = state.plan.items[state.conflictIndex];
      if (!item) return { state: state.back };
      const options = conflictOptionsFor(item);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, options.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, options.length) } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return { state: state.back };
      }
      if (key.name === 'enter' || key.name === 'space') {
        const choice = options[state.cursor]?.value ?? 'cancel';
        if (choice === 'cancel') return enterMain();
        applyConflictChoice(state.plan, state.conflictIndex, choice);
        const next = nextConflictIndex(state.plan, state.conflictIndex + 1);
        if (next === -1) return { state, intent: { type: 'execute', plan: state.plan } };
        return { state: { kind: 'install-conflict', plan: state.plan, conflictIndex: next, cursor: 0, back: state.back } };
      }
      return { state };
    }

    case 'uninstall-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterUninstallScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'uninstall-skills': {
      const visible = visibleUninstallChoices(state, ctx);
      const allChoices = uninstallChoices(ctx, state.scope);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleUninstallChoices(state, ctx).length) };
      }
      const backToScope = (): TuiTransition => ({
        state: {
          kind: 'uninstall-scope',
          cursor: state.scope === 'global' ? 1 : 0,
          resumeSkills: state.selected,
        },
      });
      if (key.name === 'tab') {
        const scope = otherScope(state.scope);
        const choices = uninstallChoices(ctx, scope);
        return {
          state: {
            kind: 'uninstall-skills',
            scope,
            cursor: 0,
            selected: choices.length > 0 ? [choices[0]!.skill.name] : [],
            filterText: '',
            filterActive: false,
            detailOpen: false,
          },
        };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, visible.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, visible.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...base, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape') {
        if (state.detailOpen) return { state: { ...base, detailOpen: false } };
        if (state.filterText !== '') return { state: { ...base, filterText: '', cursor: 0 } };
        return backToScope();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return backToScope();
      if (key.name === 'space') {
        const target = visible[state.cursor]?.skill.name;
        if (target === undefined) return { state: base };
        const selected = state.selected.includes(target)
          ? state.selected.filter((name) => name !== target)
          : [...state.selected, target];
        return { state: { ...base, selected } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const selected = new Set(state.selected);
        for (const choice of visible) selected.add(choice.skill.name);
        return { state: { ...base, selected: [...selected] } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const visibleNames = new Set(visible.map((choice) => choice.skill.name));
        return { state: { ...base, selected: state.selected.filter((name) => !visibleNames.has(name)) } };
      }
      if (key.name === 'enter') {
        if (allChoices.length === 0) return { state: base };
        const ordered = orderedSelection(ctx, state.selected);
        if (ordered.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        const kinds = uninstallLocationKinds(ctx, state.scope, ordered);
        return {
          state: {
            kind: 'uninstall-locations',
            scope: state.scope,
            cursor: 0,
            selectedKinds: kinds,
            skillNames: ordered,
            backSkillCursor: state.cursor,
            backSkillFilterText: state.filterText,
            backSkillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'uninstall-locations': {
      const kinds = uninstallLocationKinds(ctx, state.scope, state.skillNames);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      const backToSkills = (): TuiTransition => ({
        state: {
          kind: 'uninstall-skills',
          scope: state.scope,
          cursor: state.backSkillCursor,
          selected: state.skillNames,
          filterText: state.backSkillFilterText,
          filterActive: state.backSkillFilterActive,
        },
      });
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, kinds.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, kinds.length) } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return backToSkills();
      }
      if (key.name === 'space') {
        const kind = kinds[state.cursor];
        if (!kind) return { state: base };
        const selectedKinds = state.selectedKinds.includes(kind)
          ? state.selectedKinds.filter((k) => k !== kind)
          : [...state.selectedKinds, kind];
        return { state: { ...base, selectedKinds } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        return { state: { ...base, selectedKinds: kinds } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        return { state: { ...base, selectedKinds: [] } };
      }
      if (key.name === 'enter') {
        const chosen = canonicalKinds(state.selectedKinds.filter((kind) => kinds.includes(kind)));
        if (chosen.length === 0) return { state: { ...state, hint: 'Select at least 1 location' } };
        let plan: Plan;
        try {
          plan = uninstallPreviewFor(ctx, state.scope, state.skillNames, chosen);
        } catch (err) {
          return { state: noticeFromError(err) };
        }
        return {
          state: {
            kind: 'uninstall-preview',
            plan,
            cursor: 0,
            selectedKinds: chosen,
            skillNames: state.skillNames,
            backSkillCursor: state.backSkillCursor,
            backSkillFilterText: state.backSkillFilterText,
            backSkillFilterActive: state.backSkillFilterActive,
          },
        };
      }
      return { state: base };
    }

    case 'uninstall-preview': {
      const count = state.plan.items.length;
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: moveScroll(state.cursor, -8, count) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: moveScroll(state.cursor, 8, count) } };
      const backToLocations = (): TuiTransition => ({
        state: {
          kind: 'uninstall-locations',
          scope: state.plan.scope,
          cursor: 0,
          selectedKinds: state.selectedKinds,
          skillNames: state.skillNames,
          backSkillCursor: state.backSkillCursor,
          backSkillFilterText: state.backSkillFilterText,
          backSkillFilterActive: state.backSkillFilterActive,
        },
      });
      if (key.name === 'enter' || key.name === 'escape') return backToLocations();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToLocations();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        const conflict = nextConflictIndex(state.plan, 0);
        if (conflict !== -1) {
          return { state: { kind: 'uninstall-conflict', plan: state.plan, conflictIndex: conflict, cursor: 0, back: state } };
        }
        if (state.plan.items.some((item) => item.action === 'remove' && item.requiresExtraConfirm)) {
          return { state: { kind: 'uninstall-extra', plan: state.plan, cursor: 0, back: state } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'uninstall-conflict': {
      const item = state.plan.items[state.conflictIndex];
      if (!item) return { state: state.back };
      const options = uninstallConflictOptions();
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, options.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, options.length) } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return { state: state.back };
      }
      if (key.name === 'enter' || key.name === 'space') {
        const choice = options[state.cursor]?.value ?? 'cancel';
        if (choice === 'cancel') return enterMain();
        applyConflictChoice(state.plan, state.conflictIndex, choice);
        const next = nextConflictIndex(state.plan, state.conflictIndex + 1);
        if (next !== -1) {
          return { state: { kind: 'uninstall-conflict', plan: state.plan, conflictIndex: next, cursor: 0, back: state.back } };
        }
        if (state.plan.items.some((it) => it.action === 'remove' && it.requiresExtraConfirm)) {
          return { state: { kind: 'uninstall-extra', plan: state.plan, cursor: 0, back: state.back } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'uninstall-extra': {
      const count = state.plan.items.length;
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      // `[y/N]` defaults to No: only an explicit y/Y confirms; Enter, N, Esc and q all return to the preview.
      if (
        key.name === 'escape' ||
        key.name === 'enter' ||
        (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q'))
      ) {
        return { state: state.back };
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'update-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterUpdateScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'update-skills': {
      const visible = visibleUpdateChoices(state, ctx);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleUpdateChoices(state, ctx).length) };
      }
      const backToScope = (): TuiTransition => ({
        state: {
          kind: 'update-scope',
          cursor: state.scope === 'global' ? 1 : 0,
          resumeSkills: state.selected,
        },
      });
      if (key.name === 'tab') {
        const scope = otherScope(state.scope);
        const choices = updateChoices(ctx, scope);
        return {
          state: {
            kind: 'update-skills',
            scope,
            cursor: 0,
            selected: choices.map((choice) => choice.skill.name),
            filterText: '',
            filterActive: false,
            detailOpen: false,
          },
        };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, visible.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, visible.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...base, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape') {
        if (state.detailOpen) return { state: { ...base, detailOpen: false } };
        if (state.filterText !== '') return { state: { ...base, filterText: '', cursor: 0 } };
        return backToScope();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return backToScope();
      if (key.name === 'space') {
        const target = visible[state.cursor]?.skill.name;
        if (target === undefined) return { state: base };
        const selected = state.selected.includes(target)
          ? state.selected.filter((name) => name !== target)
          : [...state.selected, target];
        return { state: { ...base, selected } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const selected = new Set(state.selected);
        for (const choice of visible) selected.add(choice.skill.name);
        return { state: { ...base, selected: [...selected] } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const visibleNames = new Set(visible.map((choice) => choice.skill.name));
        return { state: { ...base, selected: state.selected.filter((name) => !visibleNames.has(name)) } };
      }
      if (key.name === 'enter') {
        const ordered = orderedSelection(ctx, state.selected);
        if (ordered.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        let plan: Plan;
        try {
          plan = updatePreviewFor(ctx, state.scope, ordered);
        } catch (err) {
          return { state: noticeFromError(err) };
        }
        return {
          state: {
            kind: 'update-preview',
            plan,
            cursor: 0,
            verbose: true,
            skillSelected: state.selected,
            skillCursor: state.cursor,
            skillFilterText: state.filterText,
            skillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'update-preview': {
      const count = state.plan.items.length;
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: moveScroll(state.cursor, -8, count) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: moveScroll(state.cursor, 8, count) } };
      if (key.name === 'char' && (key.ch === 'v' || key.ch === 'V')) {
        return { state: { ...state, verbose: !state.verbose } };
      }
      const backToSkills = (): TuiTransition => ({
        state: {
          kind: 'update-skills',
          scope: state.plan.scope,
          cursor: state.skillCursor,
          selected: state.skillSelected,
          filterText: state.skillFilterText,
          filterActive: state.skillFilterActive,
        },
      });
      if (key.name === 'enter' || key.name === 'escape') return backToSkills();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToSkills();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'list': {
      const rows = visibleListRows(state, ctx);
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleListRows(state, ctx).length) };
      }
      if (key.name === 'tab') {
        return { state: { ...state, scope: otherScope(state.scope), cursor: 0 } };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, rows.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, rows.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...state, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...state, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape') {
        if (state.detailOpen) return { state: { ...state, detailOpen: false } };
        if (state.filterText !== '') return { state: { ...state, filterText: '', cursor: 0 } };
        return enterMain();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return enterMain();
      if (key.name === 'enter' || (key.name === 'char' && (key.ch === 'i' || key.ch === 'I'))) {
        const row = rows[clamp(state.cursor, rows.length)];
        if (!row) return { state };
        let selectedSkills: string[];
        if (row.kind === 'group') {
          const compat = row.entries
            .map((entry) => entry.skill)
            .filter((skill) => isSkillCompatible(skill, ctx.platform))
            .map((skill) => skill.name);
          selectedSkills = compat.length > 0 ? compat : row.entries.map((entry) => entry.skill.name);
        } else {
          selectedSkills = [row.entry.skill.name];
        }
        const env = envForScope(ctx, state.scope);
        return {
          state: {
            kind: 'install-agents',
            scope: state.scope,
            cursor: 0,
            claudeSelected: isAgentDetected('claude', env),
            filterText: '',
            filterActive: false,
            selectedSkills,
            skillCursor: 0,
            skillFilterText: '',
            skillFilterActive: false,
            backToList: state,
          },
        };
      }
      return { state };
    }

    case 'help': {
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: Math.max(0, state.cursor - 1) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: Math.min(2000, state.cursor + 1) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: Math.max(0, state.cursor - 10) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: Math.min(2000, state.cursor + 10) } };
      if (key.name === 'enter' || key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'version': {
      if (key.name === 'enter' || key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'progress': {
      // Only Ctrl+C (handled above) is meaningful while executing.
      return { state };
    }

    case 'result': {
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: Math.max(0, state.cursor - 1) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: Math.min(400, state.cursor + 1) } };
      }
      if (key.name === 'enter') return enterMain();
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return { state, intent: { type: 'exit', code: state.report.exitCode } };
      }
      return { state };
    }

    case 'notice': {
      if (key.name === 'enter') return enterMain();
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return exitIntent(state.exitCode);
      }
      return { state };
    }

    default:
      return { state };
  }
}

// Keep helper exports referenced for renderers/tests.
export { locationAgent, locationImpact, diffSummaryText, invalidReasonText };
export type { ListRow, LocationKind, AgentId };
