import {
  AGENT_DISPLAY_ORDER,
  AGENT_MAP,
  locationAgent,
  locationImpact,
  type ScopeEnv,
} from '../../agents.js';
import { EXIT, errorInfoFromUnknown } from '../../errors.js';
import { diffSummaryText, invalidReasonText } from '../../status.js';
import type { AgentId, Plan, Scope, SnapshotSkill } from '../../types.js';
import type { KeyEvent } from '../keys.js';
import type { ProgressEntry, TuiContext, TuiState, TuiTransition } from './types.js';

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
export function orderedSelection(ctx: TuiContext, selected: readonly string[]): string[] {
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

export function wrap(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

export function clamp(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(index, 0), count - 1);
}

export function moveScroll(index: number, delta: number, count: number): number {
  return clamp(index + delta, count);
}

export function noticeState(title: string, lines: string[], exitCode = 0): TuiState {
  return { kind: 'notice', title, lines, cursor: 0, exitCode };
}

export function noticeFromError(err: unknown): TuiState {
  const info = errorInfoFromUnknown(err, { code: 'E_INTERNAL' });
  return noticeState('Cannot continue', [`[failed] ${info.code}: ${info.message}`], 0);
}

export function enterMain(): TuiTransition {
  return { state: { kind: 'main', cursor: 0 } };
}

export function exitIntent(code: number): TuiTransition {
  return { state: { kind: 'main', cursor: 0 }, intent: { type: 'exit', code } };
}

export type FilterableState = { cursor: number; filterText: string; filterActive: boolean; hint?: string };

/**
 * Handle a key while the filter input is active. Only text editing keys act;
 * every other key is swallowed so typing never triggers shortcuts.
 */
export function reduceFilterInput<S extends FilterableState>(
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


export { locationAgent, locationImpact, diffSummaryText, invalidReasonText };
