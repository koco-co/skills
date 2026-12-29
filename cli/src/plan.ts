import {
  agentScopedLocationKinds,
  canonicalKinds,
  displayPath,
  installLocationKinds,
  locateSkill,
  locationAgent,
  scopeRoot,
  sharedDirWarnings,
  stripLastSegment,
} from './agents.js';
import type { ScopeEnv } from './agents.js';
import { AppError, EXIT } from './errors.js';
import { inspectTarget, invalidReasonText } from './status.js';
import type {
  AgentId,
  DiffCounts,
  LocationKind,
  Plan,
  PlanItem,
  Scope,
  Snapshot,
  SnapshotSkill,
  TargetInspection,
  WriteCommand,
} from './types.js';

export interface BasePlanOptions {
  snapshot: Snapshot;
  env: ScopeEnv;
  force?: boolean;
  interactive?: boolean;
}

function makeItem(
  command: WriteCommand,
  skill: SnapshotSkill,
  kind: LocationKind,
  _env: ScopeEnv,
  inspection: TargetInspection,
  counts: DiffCounts | undefined,
  targetPath: string,
  targetDisplay: string,
): PlanItem {
  return {
    command,
    skill: skill.name,
    group: skill.group,
    agent: locationAgent(kind),
    locationKind: kind,
    targetPath,
    displayPath: targetDisplay,
    dirDisplay: stripLastSegment(targetDisplay),
    status: inspection.status,
    invalidReason: inspection.reason,
    counts,
    action: 'skip',
    overwrite: false,
    contentModified: false,
    requiresExtraConfirm: false,
    skippedConflict: false,
  };
}

function inspect(
  snapshot: Snapshot,
  skill: SnapshotSkill,
  kind: LocationKind,
  env: ScopeEnv,
): { targetPath: string; targetDisplay: string; inspection: TargetInspection; counts?: DiffCounts } {
  const manifest = snapshot.manifest(skill);
  const targetPath = locateSkill(kind, skill.name, env);
  const targetDisplay = displayPath(targetPath, env);
  const inspection = inspectTarget(skill, manifest, targetPath);
  const counts = inspection.counts ? { ...inspection.counts } : undefined;
  return { targetPath, targetDisplay, inspection, counts };
}

function conflictMessageDiffers(inspection: TargetInspection, forceHint: string): string {
  const c = inspection.counts;
  const detail = c ? ` (~${c.modified}, +${c.added}, -${c.removed})` : '';
  return `Target content differs from built-in snapshot${detail}; ${forceHint}`;
}

/** List distinct groups present in the snapshot in sorted order. */
export function listSnapshotGroups(snapshot: Snapshot): string[] {
  return [...new Set(snapshot.skills.map((skill) => skill.group))].sort();
}

/**
 * Resolve requested `--skill` and `--group` filters into snapshot skills (preserving snapshot order).
 * When both are provided, returns their deduplicated union.
 */
export function resolveSkillSelection(
  snapshot: Snapshot,
  skillNames: readonly string[] | null,
  groups: readonly string[] | null,
  command: WriteCommand | 'list',
): SnapshotSkill[] {
  const hasSkills = skillNames !== null && skillNames.length > 0;
  const hasGroups = groups !== null && groups.length > 0;
  if (!hasSkills && !hasGroups) return [...snapshot.skills];

  const selectedNames = new Set<string>();

  if (hasGroups) {
    const validGroups = listSnapshotGroups(snapshot);
    const validSet = new Set(validGroups);
    const unknownGroups: string[] = [];
    for (const group of groups) {
      if (!validSet.has(group) && !unknownGroups.includes(group)) unknownGroups.push(group);
    }
    if (unknownGroups.length > 0) {
      throw new AppError(
        'E_UNKNOWN_GROUP',
        `Unknown group: ${unknownGroups.join(', ')} (available: ${validGroups.join(', ')})`,
        { exitCode: EXIT.USAGE },
      );
    }
    const wantedGroups = new Set(groups);
    for (const skill of snapshot.skills) {
      if (wantedGroups.has(skill.group)) selectedNames.add(skill.name);
    }
  }

  if (hasSkills) {
    const seen = new Set<string>();
    for (const name of skillNames) {
      if (seen.has(name)) {
        throw new AppError('E_DUPLICATE_SKILL', `Duplicate skill in request: ${name}`, {
          skill: name,
          exitCode: EXIT.USAGE,
        });
      }
      seen.add(name);
    }
    const unknown: string[] = [];
    for (const name of skillNames) {
      if (!snapshot.getSkill(name)) unknown.push(name);
      else selectedNames.add(name);
    }
    if (unknown.length > 0) {
      throw new AppError(
        'E_UNKNOWN_SKILL',
        `Unknown skill: ${unknown.join(', ')} (run \`sk list\` to view built-in skills)`,
        { skill: unknown[0] ?? null, exitCode: EXIT.USAGE },
      );
    }
  }

  const selected = snapshot.skills.filter((skill) => selectedNames.has(skill.name));
  if (selected.length !== selectedNames.size) {
    throw new AppError('E_DUPLICATE_SKILL', `Duplicate skill in request (${command})`, { exitCode: EXIT.USAGE });
  }
  return selected;
}

/** Resolve requested skill names against the snapshot. Duplicate names are an error. */
export function selectSkills(
  snapshot: Snapshot,
  skillNames: readonly string[] | null,
  command: WriteCommand,
): SnapshotSkill[] {
  return resolveSkillSelection(snapshot, skillNames, null, command);
}

function basePlan(
  command: WriteCommand,
  env: ScopeEnv,
  locations: readonly LocationKind[],
  force: boolean,
  interactive: boolean,
  warnings: string[],
): Plan {
  return {
    command,
    scope: env.scope as Scope,
    root: scopeRoot(env),
    cwd: env.cwd,
    home: env.home,
    force,
    interactive,
    locations: [...locations],
    items: [],
    warnings,
  };
}

function assertUniqueTargets(plan: Plan): void {
  const keys = new Map<string, PlanItem>();
  const paths = new Map<string, PlanItem>();
  for (const item of plan.items) {
    const key = `${item.locationKind}\u0000${item.skill}`;
    if (keys.has(key)) {
      throw new AppError('E_DUPLICATE_SKILL', `Duplicate skill in plan: ${item.skill}`, {
        skill: item.skill,
        path: item.targetPath,
        exitCode: EXIT.USAGE,
      });
    }
    keys.set(key, item);
    const lowerPath = item.targetPath.toLowerCase();
    const existing = paths.get(lowerPath);
    if (existing) {
      throw new AppError(
        'E_DUPLICATE_SKILL',
        `Multiple targets point to the same path: ${item.displayPath} (${existing.skill} and ${item.skill})`,
        { skill: item.skill, path: item.targetPath, exitCode: EXIT.USAGE },
      );
    }
    paths.set(lowerPath, item);
  }
}

export interface InstallPlanOptions extends BasePlanOptions {
  agentIds?: readonly AgentId[] | null;
  skillNames?: readonly string[] | null;
  groups?: readonly string[] | null;
  locationKinds?: readonly LocationKind[];
}

/**
 * Build the install plan. `install` writes `.agents/skills` always and `.claude/skills` when
 * claude is selected; differing targets are conflicts unless `--force` is set; invalid targets
 * are conflicts even with `--force`.
 */
export function buildInstallPlan(options: InstallPlanOptions): Plan {
  const { snapshot, env, force = false, interactive = false } = options;
  const agentIds = options.agentIds ?? null;
  const locations = options.locationKinds
    ? canonicalKinds(options.locationKinds)
    : installLocationKinds(agentIds ?? []);
  const skills = resolveSkillSelection(snapshot, options.skillNames ?? null, options.groups ?? null, 'install');
  const plan = basePlan('install', env, locations, force, interactive, []);

  for (const skill of skills) {
    for (const kind of locations) {
      const info = inspect(snapshot, skill, kind, env);
      const item = makeItem('install', skill, kind, env, info.inspection, info.counts, info.targetPath, info.targetDisplay);
      switch (info.inspection.status) {
        case 'missing':
          item.action = 'install';
          break;
        case 'same':
          item.action = 'skip';
          item.skipReason = 'already-current';
          break;
        case 'differs':
          item.contentModified = true;
          if (force) {
            item.action = 'install';
            item.overwrite = true;
          } else {
            item.action = 'conflict';
            item.conflictCode = 'E_CONFLICT';
            item.conflictMessage = conflictMessageDiffers(info.inspection, '--force not specified');
          }
          break;
        case 'invalid':
          item.action = 'conflict';
          item.conflictCode = 'E_INVALID_TARGET';
          item.conflictMessage = `Invalid target: ${invalidReasonText(info.inspection.reason)}; --force will not overwrite it`;
          break;
      }
      plan.items.push(item);
    }
  }
  assertUniqueTargets(plan);
  return plan;
}

export interface UninstallPlanOptions extends BasePlanOptions {
  agentIds?: readonly AgentId[] | null;
  skillNames?: readonly string[] | null;
  groups?: readonly string[] | null;
  locationKinds?: readonly LocationKind[];
}

/**
 * Build the uninstall plan. Only targets which are directories with a parseable SKILL.md whose
 * `name` matches the snapshot skill are eligible. Differing targets are conflicts for
 * non-interactive use unless `--force`; in interactive use they require an extra confirmation.
 */
export function buildUninstallPlan(options: UninstallPlanOptions): Plan {
  const { snapshot, env, force = false, interactive = false } = options;
  const agentIds = options.agentIds ?? null;
  const locations = options.locationKinds
    ? canonicalKinds(options.locationKinds)
    : agentScopedLocationKinds(agentIds);
  const skills = resolveSkillSelection(snapshot, options.skillNames ?? null, options.groups ?? null, 'uninstall');
  const warnings = options.locationKinds ? [] : sharedDirWarnings(agentIds);
  const plan = basePlan('uninstall', env, locations, force, interactive, warnings);

  for (const skill of skills) {
    for (const kind of locations) {
      const info = inspect(snapshot, skill, kind, env);
      const { inspection } = info;
      if (inspection.status === 'missing') continue;
      const item = makeItem('uninstall', skill, kind, env, inspection, info.counts, info.targetPath, info.targetDisplay);

      if (inspection.status === 'invalid') {
        item.action = 'conflict';
        item.conflictCode = 'E_INVALID_TARGET';
        item.conflictMessage = `Invalid target: ${invalidReasonText(inspection.reason)}; refusing to remove`;
        plan.items.push(item);
        continue;
      }
      if (inspection.skillName !== skill.name) {
        item.action = 'conflict';
        item.conflictCode = 'E_INVALID_TARGET';
        item.conflictMessage = `Directory name does not match SKILL.md name (${inspection.skillName ?? 'missing'}); refusing to remove`;
        plan.items.push(item);
        continue;
      }
      if (inspection.status === 'same') {
        item.action = 'remove';
      } else {
        item.contentModified = true;
        if (force) {
          item.action = 'remove';
          item.overwrite = true;
          item.requiresExtraConfirm = false;
        } else if (interactive) {
          item.action = 'remove';
          item.overwrite = true;
          item.requiresExtraConfirm = true;
        } else {
          item.action = 'conflict';
          item.conflictCode = 'E_CONFLICT';
          item.conflictMessage = conflictMessageDiffers(inspection, 'pass --force to remove');
        }
      }
      plan.items.push(item);
    }
  }
  assertUniqueTargets(plan);
  return plan;
}

export interface UpdatePlanOptions extends BasePlanOptions {
  agentIds?: readonly AgentId[] | null;
  skillNames?: readonly string[] | null;
  groups?: readonly string[] | null;
  locationKinds?: readonly LocationKind[];
}

/**
 * Build the update plan. Only installed copies belonging to this snapshot are refreshed;
 * missing/invalid/foreign targets are left untouched. Differing items are updated in place
 * (`--force` is accepted for symmetry but update already overwrites differing copies).
 */
export function buildUpdatePlan(options: UpdatePlanOptions): Plan {
  const { snapshot, env, force = false, interactive = false } = options;
  const agentIds = options.agentIds ?? null;
  const locations = options.locationKinds
    ? canonicalKinds(options.locationKinds)
    : agentScopedLocationKinds(agentIds);
  const skills = resolveSkillSelection(snapshot, options.skillNames ?? null, options.groups ?? null, 'update');
  const warnings = options.locationKinds ? [] : sharedDirWarnings(agentIds);
  const plan = basePlan('update', env, locations, force, interactive, warnings);

  for (const skill of skills) {
    for (const kind of locations) {
      const info = inspect(snapshot, skill, kind, env);
      const { inspection } = info;
      if (inspection.status === 'missing') continue;
      if (inspection.status === 'invalid') continue;
      if (inspection.skillName !== skill.name) continue;
      const item = makeItem('update', skill, kind, env, inspection, info.counts, info.targetPath, info.targetDisplay);
      // `update` only lists differing items; up-to-date copies are not part of the plan.
      if (inspection.status === 'same') continue;
      item.action = 'update';
      item.overwrite = true;
      item.contentModified = true;
      item.requiresExtraConfirm = false;
      plan.items.push(item);
    }
  }
  assertUniqueTargets(plan);
  return plan;
}

export interface PlanSummary {
  total: number;
  newCount: number;
  overwriteCount: number;
  sameSkipCount: number;
  conflictCount: number;
  updateCount: number;
  removeCount: number;
  skippedConflictCount: number;
  actionableCount: number;
  skillCount: number;
}

export function summarizePlan(plan: Plan): PlanSummary {
  let newCount = 0;
  let overwriteCount = 0;
  let sameSkipCount = 0;
  let conflictCount = 0;
  let updateCount = 0;
  let removeCount = 0;
  let skippedConflictCount = 0;
  let actionableCount = 0;
  const skills = new Set<string>();
  for (const item of plan.items) {
    skills.add(item.skill);
    if (item.action === 'install') {
      actionableCount++;
      if (item.status === 'missing') newCount++;
      else overwriteCount++;
    } else if (item.action === 'update') {
      actionableCount++;
      updateCount++;
    } else if (item.action === 'remove') {
      actionableCount++;
      removeCount++;
    } else if (item.action === 'skip') {
      if (item.skippedConflict) {
        skippedConflictCount++;
      } else if (item.skipReason === 'already-current') {
        sameSkipCount++;
      }
    } else if (item.action === 'conflict') {
      conflictCount++;
    }
  }
  return {
    total: plan.items.length,
    newCount,
    overwriteCount,
    sameSkipCount,
    conflictCount,
    updateCount,
    removeCount,
    skippedConflictCount,
    actionableCount,
    skillCount: skills.size,
  };
}

/** Map agents for update/uninstall from CLI positional args. */
export function parseAgentArgs(raw: readonly string[]): AgentId[] {
  return raw as AgentId[];
}
