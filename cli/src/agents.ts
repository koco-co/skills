import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AgentId, LocationKind, Scope } from './types.js';

export interface AgentConfig {
  id: AgentId;
  label: string;
  /** Agent's own skill directory (relative to project root). */
  projectDir: string;
  /** Agent's own skill directory (relative to HOME, or `$XDG_CONFIG_HOME`). */
  globalDir: string;
  /** Whether the agent reads the shared `.agents/skills` directory. */
  readsAgentsDir: boolean;
  /** Directories (relative to the scope root) used to detect the agent. */
  detectDirs: string[];
}

/**
 * Central agent registry. Every path decision in the CLI is derived from this table.
 * - universal / codex / cursor / gemini / opencode read `.agents/skills`.
 * - claude uses its own `.claude/skills`.
 * - opencode's global directory follows `XDG_CONFIG_HOME`.
 */
export const AGENTS: readonly AgentConfig[] = [
  {
    id: 'universal',
    label: 'Universal',
    projectDir: '.agents/skills',
    globalDir: '~/.agents/skills',
    readsAgentsDir: true,
    detectDirs: ['.agents'],
  },
  {
    id: 'codex',
    label: 'Codex',
    projectDir: '.agents/skills',
    globalDir: '~/.agents/skills',
    readsAgentsDir: true,
    detectDirs: ['.codex'],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    projectDir: '.cursor/skills',
    globalDir: '~/.cursor/skills',
    readsAgentsDir: true,
    detectDirs: ['.cursor'],
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    projectDir: '.gemini/skills',
    globalDir: '~/.gemini/skills',
    readsAgentsDir: true,
    detectDirs: ['.gemini'],
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    projectDir: '.opencode/skills',
    globalDir: '$XDG_CONFIG_HOME/opencode/skills',
    readsAgentsDir: true,
    detectDirs: ['.opencode'],
  },
  {
    id: 'claude',
    label: 'Claude Code',
    projectDir: '.claude/skills',
    globalDir: '~/.claude/skills',
    readsAgentsDir: false,
    detectDirs: ['.claude'],
  },
] as const;

export const AGENT_MAP: ReadonlyMap<AgentId, AgentConfig> = new Map(AGENTS.map((agent) => [agent.id, agent]));

export interface LocationConfig {
  kind: LocationKind;
  /** Agent used for reporting in JSON / text output. */
  agent: AgentId;
  /** Agent whose registry entry defines the directory. */
  owner: AgentId;
  /** Human readable impact of writing this directory. */
  impact: string;
  /** Only installed by explicit agent requests, never by default. */
  historyOnly: boolean;
}

export const LOCATIONS: readonly LocationConfig[] = [
  {
    kind: 'agents',
    agent: 'universal',
    owner: 'universal',
    impact: 'codex cursor gemini opencode',
    historyOnly: false,
  },
  { kind: 'claude', agent: 'claude', owner: 'claude', impact: 'claude', historyOnly: false },
  { kind: 'cursor', agent: 'cursor', owner: 'cursor', impact: 'cursor（历史目录）', historyOnly: true },
  { kind: 'gemini', agent: 'gemini', owner: 'gemini', impact: 'gemini（历史目录）', historyOnly: true },
  { kind: 'opencode', agent: 'opencode', owner: 'opencode', impact: 'opencode（历史目录）', historyOnly: true },
] as const;

export const LOCATION_MAP: ReadonlyMap<LocationKind, LocationConfig> = new Map(
  LOCATIONS.map((location) => [location.kind, location]),
);

export const ALL_LOCATION_KINDS: readonly LocationKind[] = ['agents', 'claude', 'cursor', 'gemini', 'opencode'];

/** Order used by agent-selection screens (matches the TUI design). */
export const AGENT_DISPLAY_ORDER: readonly AgentId[] = [
  'universal',
  'claude',
  'codex',
  'cursor',
  'gemini',
  'opencode',
];

export type PathApi = Pick<
  typeof path.posix,
  'join' | 'resolve' | 'relative' | 'dirname' | 'basename' | 'normalize' | 'isAbsolute' | 'sep'
>;

export interface ScopeEnv {
  scope: Scope;
  cwd: string;
  home: string;
  /** Value of XDG_CONFIG_HOME; falls back to `$HOME/.config`. */
  xdgConfigHome?: string;
  env?: Record<string, string | undefined>;
  pathApi?: PathApi;
}

export function pathApiOf(env: Pick<ScopeEnv, 'pathApi'>): PathApi {
  return env.pathApi ?? path;
}

export function xdgConfigHomeOf(env: ScopeEnv): string {
  const api = pathApiOf(env);
  const raw = env.xdgConfigHome ?? env.env?.XDG_CONFIG_HOME ?? '';
  if (raw && api.isAbsolute(raw)) return api.normalize(raw);
  return api.join(env.home, '.config');
}

export function isAgentId(value: string): value is AgentId {
  return AGENT_MAP.has(value as AgentId);
}

export function agentConfig(id: AgentId): AgentConfig {
  const config = AGENT_MAP.get(id);
  if (!config) throw new Error(`Unknown agent: ${id}`);
  return config;
}

/** Expand a registry directory spec for the given scope. */
export function expandDirSpec(spec: string, env: ScopeEnv): string {
  const api = pathApiOf(env);
  const segments = spec.split('/').filter((segment) => segment !== '');
  let base: string;
  if (spec.startsWith('~/')) {
    base = env.home;
    segments.shift();
  } else if (spec.startsWith('$XDG_CONFIG_HOME/')) {
    base = xdgConfigHomeOf(env);
    segments.shift();
  } else if (api.isAbsolute(spec)) {
    return api.normalize(spec);
  } else {
    base = env.cwd;
  }
  return api.normalize(api.join(base, ...segments));
}

/** Resolve an agent's own skills directory for project or global scope. */
export function resolveAgentDir(agentId: AgentId, env: ScopeEnv): string {
  const config = agentConfig(agentId);
  return expandDirSpec(env.scope === 'project' ? config.projectDir : config.globalDir, env);
}

/** Resolve a concrete write/inspect location for the given scope. */
export function resolveLocationDir(kind: LocationKind, env: ScopeEnv): string {
  const location = LOCATION_MAP.get(kind);
  if (!location) throw new Error(`Unknown location: ${kind}`);
  return resolveAgentDir(location.owner, env);
}

export function locateSkill(kind: LocationKind, skillName: string, env: ScopeEnv): string {
  const api = pathApiOf(env);
  return api.join(resolveLocationDir(kind, env), skillName);
}

export function locationAgent(kind: LocationKind): AgentId {
  return LOCATION_MAP.get(kind)!.agent;
}

export function locationImpact(kind: LocationKind): string {
  return LOCATION_MAP.get(kind)!.impact;
}

export function locationConfig(kind: LocationKind): LocationConfig {
  return LOCATION_MAP.get(kind)!;
}

/** Canonical directory ordering used for plans and tables. */
export function canonicalKinds(kinds: Iterable<LocationKind>): LocationKind[] {
  const set = new Set(kinds);
  return ALL_LOCATION_KINDS.filter((kind) => set.has(kind));
}

/**
 * Locations written by `install` for the selected agents.
 * `.agents/skills` is always written; `.claude/skills` is added when claude is selected.
 */
export function installLocationKinds(agentIds: readonly AgentId[]): LocationKind[] {
  const set = new Set<LocationKind>(['agents']);
  if (agentIds.includes('claude')) set.add('claude');
  return canonicalKinds(set);
}

/**
 * Locations considered by `uninstall` (and `update`) for explicitly named agents.
 * `null` means no agents were specified: all scopes' locations are considered.
 */
export function agentScopedLocationKinds(agentIds: readonly AgentId[] | null): LocationKind[] {
  if (agentIds === null || agentIds.length === 0) return [...ALL_LOCATION_KINDS];
  const set = new Set<LocationKind>();
  for (const id of agentIds) {
    switch (id) {
      case 'universal':
      case 'codex':
        set.add('agents');
        break;
      case 'claude':
        set.add('claude');
        break;
      case 'cursor':
        set.add('agents');
        set.add('cursor');
        break;
      case 'gemini':
        set.add('agents');
        set.add('gemini');
        break;
      case 'opencode':
        set.add('agents');
        set.add('opencode');
        break;
    }
  }
  return canonicalKinds(set);
}

/** Warning text for explicit compatible agents (they share `.agents/skills`). */
export function sharedDirWarnings(agentIds: readonly AgentId[] | null): string[] {
  if (!agentIds || agentIds.length === 0) return [];
  const compat = agentIds.filter(
    (id) => id === 'codex' || id === 'cursor' || id === 'gemini' || id === 'opencode',
  );
  if (compat.length === 0) return [];
  return [
    `指定 ${compat.join('、')} 会处理共享目录 .agents/skills，可能影响其他兼容 agent（codex、cursor、gemini、opencode）。`,
  ];
}

export function scopeRoot(env: ScopeEnv): string {
  return env.scope === 'project' ? env.cwd : env.home;
}

/** Detect whether an agent appears to be used in this scope. */
export function isAgentDetected(agentId: AgentId, env: ScopeEnv): boolean {
  const api = pathApiOf(env);
  const config = agentConfig(agentId);
  const root = scopeRoot(env);
  for (const dir of config.detectDirs) {
    if (existsSync(api.join(root, dir))) return true;
  }
  return existsSync(resolveAgentDir(agentId, env));
}

/** True when the agent writes its own directory in addition to (or instead of) `.agents`. */
export function agentHasOwnWriteDir(agentId: AgentId): boolean {
  return agentId === 'claude' || agentId === 'cursor' || agentId === 'gemini' || agentId === 'opencode';
}

/**
 * Forward-slash display path relative to the scope root.
 * Project scope: relative to cwd. Global scope: `~/...` when under HOME, else absolute.
 */
export function displayPath(absPath: string, env: ScopeEnv): string {
  const api = pathApiOf(env);
  const toPosix = (value: string): string => value.split(api.sep).join('/');
  if (env.scope === 'project') {
    const rel = api.relative(env.cwd, absPath);
    if (rel !== '' && !rel.startsWith('..') && !api.isAbsolute(rel)) return toPosix(rel);
    return toPosix(absPath);
  }
  const rel = api.relative(env.home, absPath);
  if (rel !== '' && !rel.startsWith('..') && !api.isAbsolute(rel)) return `~/${toPosix(rel)}`;
  return toPosix(absPath);
}

export function stripLastSegment(display: string): string {
  const normalized = display.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? normalized : normalized.slice(0, index);
}

export function benchmarkDisplayDir(kind: LocationKind, env: ScopeEnv): string {
  return displayPath(resolveLocationDir(kind, env), env);
}

export function agentLabel(id: AgentId): string {
  return agentConfig(id).label;
}
