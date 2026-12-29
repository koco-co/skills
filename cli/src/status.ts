import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ALL_LOCATION_KINDS, locateSkill, locationAgent } from './agents.js';
import type { ScopeEnv } from './agents.js';
import { displayPath, stripLastSegment } from './agents.js';
import { compareTrees } from './fs-tree.js';
import { parseSkillName } from './frontmatter.js';
import type {
  ListRow,
  LocationKind,
  SkillManifest,
  Snapshot,
  SnapshotSkill,
  TargetInspection,
} from './types.js';

/** Inspect one target directory and compare it against a snapshot skill manifest. */
export function inspectTarget(_skill: SnapshotSkill, manifest: SkillManifest, targetPath: string): TargetInspection {
  let st;
  try {
    st = lstatSync(targetPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'missing' };
    return { status: 'invalid', reason: 'unreadable' };
  }
  if (st.isSymbolicLink()) return { status: 'invalid', reason: 'symlink' };
  if (!st.isDirectory()) return { status: 'invalid', reason: 'not-directory' };

  const skillMdPath = path.join(targetPath, 'SKILL.md');
  let mdSt;
  try {
    mdSt = lstatSync(skillMdPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return { status: 'invalid', reason: code === 'ENOENT' ? 'missing-skill-md' : 'invalid-skill-md' };
  }
  if (mdSt.isSymbolicLink()) return { status: 'invalid', reason: 'invalid-skill-md' };
  if (!mdSt.isFile()) return { status: 'invalid', reason: 'invalid-skill-md' };

  let content: string;
  try {
    content = readFileSync(skillMdPath, 'utf8');
  } catch {
    return { status: 'invalid', reason: 'invalid-skill-md', skillName: undefined };
  }
  const skillName = parseSkillName(content);
  if (!skillName) return { status: 'invalid', reason: 'invalid-skill-md' };

  let comparison;
  try {
    comparison = compareTrees(manifest.entries, targetPath);
  } catch {
    return { status: 'invalid', reason: 'unreadable', skillName };
  }
  if (comparison.same) {
    return { status: 'same', skillName, counts: { added: 0, modified: 0, removed: 0 } };
  }
  return { status: 'differs', skillName, counts: comparison.counts };
}

export function invalidReasonText(reason: string | undefined): string {
  switch (reason) {
    case 'symlink':
      return 'target is a symlink';
    case 'not-directory':
      return 'target is not a directory';
    case 'missing-skill-md':
      return 'missing SKILL.md';
    case 'invalid-skill-md':
      return 'SKILL.md is missing a parseable name';
    case 'unreadable':
      return 'target is unreadable';
    default:
      return 'invalid target';
  }
}

export function diffSummaryText(counts: { added: number; modified: number; removed: number } | undefined): string {
  if (!counts) return '';
  if (counts.added === 0 && counts.modified === 0 && counts.removed === 0) return 'directory structure differs';
  return `~${counts.modified}  +${counts.added}  -${counts.removed}`;
}

export function listLocations(env: ScopeEnv, kinds: readonly LocationKind[] = ALL_LOCATION_KINDS) {
  return kinds.map((kind) => ({
    kind,
    agent: locationAgent(kind),
    absDir: locateSkill(kind, '', env).replace(/[\\/]+$/, ''),
    displayDir: displayPath(locateSkill(kind, '', env), env),
  }));
}

/** Build list rows for every snapshot skill across the given locations. */
export function buildListRows(
  snapshot: Snapshot,
  env: ScopeEnv,
  kinds: readonly LocationKind[] = ALL_LOCATION_KINDS,
): ListRow[] {
  const rows: ListRow[] = [];
  for (const skill of snapshot.skills) {
    const manifest = snapshot.manifest(skill);
    for (const kind of kinds) {
      const targetPath = locateSkill(kind, skill.name, env);
      const targetDisplay = displayPath(targetPath, env);
      const inspection = inspectTarget(skill, manifest, targetPath);
      rows.push({
        skill: skill.name,
        group: skill.group,
        agent: locationAgent(kind),
        locationKind: kind,
        targetPath,
        displayPath: targetDisplay,
        dirDisplay: stripLastSegment(targetDisplay),
        status: inspection.status,
        reason: inspection.reason,
        skillName: inspection.skillName,
        counts: inspection.counts,
      });
    }
  }
  return rows;
}

export interface SkillStatusSummary {
  installed: boolean;
  label: string;
  /** current = all same; differs = some differs; invalid = only invalid; none = not installed. */
  kind: 'none' | 'current' | 'differs' | 'invalid';
}

/** Summarize a skill's per-location rows for the TUI installed view. */
export function summarizeSkillStatus(rows: readonly ListRow[]): SkillStatusSummary {
  const existing = rows.filter((row) => row.status !== 'missing');
  const valid = existing.filter((row) => row.status === 'same' || row.status === 'differs');
  if (valid.length === 0) {
    return existing.length > 0
      ? { installed: false, label: 'invalid', kind: 'invalid' }
      : { installed: false, label: 'not installed', kind: 'none' };
  }
  const anyDiffers = valid.some((row) => row.status === 'differs');
  const anyInvalid = existing.some((row) => row.status === 'invalid');
  if (!anyDiffers && !anyInvalid) return { installed: true, label: 'up to date', kind: 'current' };
  const parts: string[] = [];
  if (anyDiffers) parts.push('differs');
  if (anyInvalid) parts.push('invalid');
  return { installed: true, label: parts.join(' / '), kind: anyDiffers ? 'differs' : 'invalid' };
}

export function isEligibleForUninstall(inspection: TargetInspection, skillName: string): boolean {
  if (inspection.status !== 'same' && inspection.status !== 'differs') return false;
  return inspection.skillName === skillName;
}

export { allLocationKinds };
const allLocationKinds = ALL_LOCATION_KINDS;
