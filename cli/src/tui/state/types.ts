import type { ScopeEnv } from '../../agents.js';
import type { ExecutionReport } from '../../executor.js';
import type {
  LocationKind,
  Plan,
  PlanItem,
  ResultItem,
  Scope,
  Snapshot,
} from '../../types.js';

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
  /** Whether `--force` was passed on the command line for interactive flows. */
  force?: boolean;
  /** Whether debug details should be included in unexpected error messages. */
  debug?: boolean;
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
