import {
  AGENT_MAP,
  ALL_LOCATION_KINDS,
  canonicalKinds,
  type ScopeEnv,
} from '../../agents.js';
import {
  buildListRows,
  summarizeSkillStatus,
  type SkillStatusSummary,
} from '../../status.js';
import type {
  AgentId,
  DiffCounts,
  InvalidReason,
  ListRow,
  LocationKind,
  Scope,
  Snapshot,
  SnapshotSkill,
  TargetStatus,
} from '../../types.js';
import { envForScope, isSkillCompatible } from './helpers.js';
import type { TuiContext, TuiState } from './types.js';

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
