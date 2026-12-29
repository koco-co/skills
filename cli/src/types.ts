/**
 * Shared types for the @koco-co/skills CLI.
 */

export type Scope = 'project' | 'global';

export type AgentId = 'universal' | 'codex' | 'cursor' | 'gemini' | 'opencode' | 'claude';

/** Directories that this CLI knows how to inspect / write. */
export type LocationKind = 'agents' | 'claude' | 'cursor' | 'gemini' | 'opencode';

export type TargetStatus = 'missing' | 'same' | 'differs' | 'invalid';

export type InvalidReason =
  | 'symlink'
  | 'not-directory'
  | 'missing-skill-md'
  | 'invalid-skill-md'
  | 'unreadable';

export type PlanAction = 'install' | 'update' | 'remove' | 'skip' | 'conflict';

export type WriteCommand = 'install' | 'uninstall' | 'update';

export type CommandName = WriteCommand | 'list' | 'help' | 'version';

export type ResultAction = 'installed' | 'updated' | 'removed' | 'skipped' | 'conflict' | 'failed';

export interface SnapshotSkill {
  name: string;
  group: string;
  description: string;
  platforms: string[];
}

export interface SnapshotEntry {
  /** Relative path using forward slashes. */
  rel: string;
  type: 'file' | 'dir';
  abs: string;
  exec: boolean;
  size: number;
}

export interface SkillManifest {
  skill: SnapshotSkill;
  entries: SnapshotEntry[];
  files: Map<string, SnapshotEntry>;
  dirs: Map<string, SnapshotEntry>;
}

export interface Snapshot {
  assetsDir: string;
  skillsDir: string;
  schemaVersion: 1;
  commit: string;
  generatedAt: string;
  skills: SnapshotSkill[];
  getSkill(name: string): SnapshotSkill | undefined;
  manifest(skill: SnapshotSkill): SkillManifest;
  skillDir(skill: SnapshotSkill): string;
}

export interface DiffCounts {
  added: number;
  modified: number;
  removed: number;
}

export interface TargetInspection {
  status: TargetStatus;
  reason?: InvalidReason;
  /** Parsed SKILL.md name, when a parseable SKILL.md exists. */
  skillName?: string;
  counts?: DiffCounts;
}

export interface ErrorInfo {
  code: string;
  message: string;
  skill: string | null;
  path: string | null;
}

export interface PlanItem {
  command: WriteCommand;
  skill: string;
  group: string;
  /** Agent used for reporting: owner of the directory (`universal` for .agents). */
  agent: AgentId;
  locationKind: LocationKind;
  targetPath: string;
  /** Path shown to users, e.g. `.agents/skills/foo` or `~/.agents/skills/foo`. */
  displayPath: string;
  /** Parent skills dir as shown to users, e.g. `.agents/skills`. */
  dirDisplay: string;
  status: TargetStatus;
  invalidReason?: InvalidReason;
  counts?: DiffCounts;
  action: PlanAction;
  overwrite: boolean;
  contentModified: boolean;
  requiresExtraConfirm: boolean;
  /** Interactive conflict resolution chose to skip this conflict. */
  skippedConflict: boolean;
  skipReason?: string;
  conflictCode?: 'E_CONFLICT' | 'E_INVALID_TARGET';
  conflictMessage?: string;
}

export interface Plan {
  command: WriteCommand;
  scope: Scope;
  root: string;
  cwd: string;
  home: string;
  force: boolean;
  interactive: boolean;
  locations: LocationKind[];
  items: PlanItem[];
  warnings: string[];
}

export interface ResultItem {
  skill: string;
  group: string;
  agent: AgentId;
  locationKind: LocationKind;
  targetPath: string;
  displayPath: string;
  dirDisplay: string;
  action: ResultAction;
  reason?: string;
  error?: ErrorInfo;
  /** Non-fatal issue after the item's main action committed. */
  warning?: string;
  counts?: DiffCounts;
  status?: TargetStatus;
}

export interface ListRow {
  skill: string;
  group: string;
  agent: AgentId;
  locationKind: LocationKind;
  targetPath: string;
  displayPath: string;
  dirDisplay: string;
  status: TargetStatus;
  reason?: InvalidReason;
  skillName?: string;
  counts?: DiffCounts;
}

export interface JsonResultItem {
  skill: string;
  group: string;
  agent: string;
  path: string;
  action?: ResultAction;
  status?: TargetStatus;
  warning?: string;
}

export interface SelfUpdateReport {
  kind: string;
  manager: string | null;
  command: string | null;
  executed: boolean;
  exitCode: number | null;
  message: string;
}

export interface JsonOutput {
  schemaVersion: 1;
  command: CommandName | 'unknown';
  ok: boolean;
  dryRun: boolean;
  scope: Scope;
  results: JsonResultItem[];
  errors: ErrorInfo[];
  self?: SelfUpdateReport;
  help?: { topic: string | null; text: string };
  version?: {
    name: string;
    version: string;
    node: string;
    snapshot: { commit: string; generatedAt: string; skillCount: number } | null;
    snapshotError?: string;
  };
}
