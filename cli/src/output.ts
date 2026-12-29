import { ALL_LOCATION_KINDS } from './agents.js';
import type { ScopeEnv } from './agents.js';
import { summarizeResults } from './executor.js';
import type { ExecutionReport, ResultSummary } from './executor.js';
import { summarizePlan } from './plan.js';
import type { PlanSummary } from './plan.js';
import type { Plan, PlanItem } from './types.js';
import { diffSummaryText, invalidReasonText, summarizeSkillStatus } from './status.js';
import type { SkillStatusSummary } from './status.js';
import type {
  CommandName,
  ErrorInfo,
  JsonOutput,
  JsonResultItem,
  ListRow,
  LocationKind,
  ResultItem,
  Scope,
  SelfUpdateReport,
  Snapshot,
  TargetStatus,
} from './types.js';

export function scopeLabel(scope: Scope): string {
  return scope === 'project' ? 'project' : 'global';
}

export function statusLabel(status: TargetStatus): string {
  switch (status) {
    case 'missing':
      return 'not installed';
    case 'same':
      return 'up to date';
    case 'differs':
      return 'differs';
    case 'invalid':
      return 'invalid';
  }
}

export function listRowStatusText(row: ListRow): string {
  switch (row.status) {
    case 'missing':
      return 'not installed';
    case 'same':
      return 'up to date';
    case 'differs': {
      const diff = diffSummaryText(row.counts);
      return diff ? `differs (${diff})` : 'differs';
    }
    case 'invalid':
      return `invalid (${invalidReasonText(row.reason)})`;
  }
}

export function summarizeResultsLabel(summary: ResultSummary): string {
  const parts: string[] = [];
  if (summary.installed > 0) parts.push(`installed ${summary.installed}`);
  if (summary.updated > 0) parts.push(`updated ${summary.updated}`);
  if (summary.removed > 0) parts.push(`removed ${summary.removed}`);
  if (summary.skipped > 0) parts.push(`skipped ${summary.skipped}`);
  if (summary.conflict > 0) parts.push(`conflict ${summary.conflict}`);
  if (summary.failed > 0) parts.push(`failed ${summary.failed}`);
  return parts.length > 0 ? parts.join(', ') : 'no changes';
}

/** Human-readable one-line error (skill/path/code/reason). */
export function formatErrorLine(error: ErrorInfo, kind: 'error' | 'conflict' = 'error'): string {
  const tag = kind === 'conflict' ? '[conflict]' : '[failed]';
  const where = error.skill || error.path ? ` ${error.skill ?? '?'} -> ${error.path ?? '?'}` : '';
  return `${tag}${where}  (${error.code}: ${error.message})`;
}

export function isConflictError(error: ErrorInfo): boolean {
  return error.code === 'E_CONFLICT' || error.code === 'E_INVALID_TARGET';
}

export function errorKind(error: ErrorInfo): 'error' | 'conflict' {
  return isConflictError(error) ? 'conflict' : 'error';
}

/** Lines describing one plan/result item for CLI text output. */
function itemLine(item: PlanItem, result: ResultItem | undefined, dryRun: boolean): string {
  const name = item.skill;
  const path = item.displayPath;
  const details: string[] = [];
  let marker = '?';

  if (result) {
    switch (result.action) {
      case 'installed':
        marker = '+';
        details.push(dryRun ? 'would install' : 'installed');
        if (item.overwrite) details.push('overwrite');
        break;
      case 'updated':
        marker = '~';
        details.push(dryRun ? 'would update' : 'updated');
        break;
      case 'removed':
        marker = '-';
        details.push(dryRun ? 'would remove' : 'removed');
        break;
      case 'skipped':
        marker = '=';
        if (item.skippedConflict) {
          details.push('conflict skipped');
        } else if (item.skipReason === 'already-current') {
          details.push('up to date, skipped');
        } else if (item.skipReason === 'preflight-aborted') {
          details.push('preflight failed, skipped');
        } else {
          details.push('skipped');
        }
        break;
      case 'conflict':
        marker = '!';
        details.push('conflict');
        if (result.error) details.push(`${result.error.code}: ${result.error.message}`);
        break;
      case 'failed':
        marker = 'x';
        details.push('failed');
        if (result.error) details.push(`${result.error.code}: ${result.error.message}`);
        break;
    }
  } else {
    switch (item.action) {
      case 'install':
        marker = '+';
        details.push(dryRun ? 'would install' : 'install');
        if (item.overwrite) details.push('overwrite');
        break;
      case 'update':
        marker = '~';
        details.push(dryRun ? 'would update' : 'update');
        break;
      case 'remove':
        marker = '-';
        details.push(dryRun ? 'would remove' : 'remove');
        break;
      case 'skip':
        marker = '=';
        details.push('up to date, skipped');
        break;
      case 'conflict':
        marker = '!';
        details.push('conflict');
        if (item.conflictCode) details.push(`${item.conflictCode}: ${item.conflictMessage ?? 'target conflict'}`);
        break;
    }
  }
  if (item.status === 'differs' && item.counts && (item.action === 'install' || item.action === 'update' || item.action === 'remove')) {
    const diff = diffSummaryText(item.counts);
    if (diff && !details.some((d) => d.includes('~') || d.includes('directory structure'))) details.push(diff);
  }
  let line = `  ${marker} ${name} -> ${path}  (${details.join('; ')})`;
  if (result?.warning) line += `\n    warning: ${result.warning}`;
  return line;
}

function commandTitle(command: Plan['command']): string {
  return command === 'install' ? 'Install' : command === 'uninstall' ? 'Uninstall' : 'Update';
}

/** Render a plan preview (before execution / interactive confirmation). */
export function formatPlanPreviewText(plan: Plan): string {
  const lines: string[] = [];
  const title = commandTitle(plan.command);
  lines.push(`${title} plan`);
  lines.push(`Scope: ${scopeLabel(plan.scope)}  (${plan.root})`);
  lines.push('');
  if (plan.items.length === 0) {
    if (plan.command === 'update') lines.push('All installed skills match the built-in snapshot (or none installed).');
    else if (plan.command === 'uninstall') lines.push('No skills to uninstall.');
    else lines.push('Nothing to do.');
    return lines.join('\n');
  }
  let currentGroup: string | null = null;
  for (const item of plan.items) {
    if (item.group !== currentGroup) {
      currentGroup = item.group;
      lines.push(`[${item.group}]`);
    }
    lines.push(itemLine(item, undefined, false));
  }
  const summary = summarizePlan(plan);
  lines.push('');
  if (plan.command === 'install') {
    lines.push(
      `Summary: ${summary.skillCount} skill(s), ${summary.actionableCount} write(s) (new ${summary.newCount}, overwrite ${summary.overwriteCount}), skipped ${summary.sameSkipCount}, conflict ${summary.conflictCount}`,
    );
  } else if (plan.command === 'uninstall') {
    lines.push(`Summary: ${summary.removeCount} to remove, conflict ${summary.conflictCount}`);
  } else {
    lines.push(`Summary: ${summary.updateCount} to update`);
  }
  return lines.join('\n');
}

/** Render a human-readable text report for install/uninstall/update. */
export function formatReportText(report: ExecutionReport): string {
  const lines: string[] = [];
  const plan = report.plan;
  const title = commandTitle(report.command);
  lines.push(`${title} ${report.dryRun ? 'plan (dry-run, no changes written)' : 'result'}`);
  lines.push(`Scope: ${scopeLabel(report.scope)}  (${plan.root})`);
  lines.push('');

  if (plan.items.length === 0) {
    if (report.command === 'uninstall') lines.push('No skills to uninstall.');
    else if (report.command === 'update') lines.push('No skills to update (not installed or already up to date).');
    else lines.push('Nothing to do.');
  } else {
    let currentGroup: string | null = null;
    for (const [index, item] of plan.items.entries()) {
      if (item.group !== currentGroup) {
        currentGroup = item.group;
        lines.push(`[${item.group}]`);
      }
      lines.push(itemLine(item, report.results[index], report.dryRun));
    }
  }

  const summary = summarizeResults(report.results);
  const planSummary: PlanSummary = summarizePlan(plan);
  lines.push('');

  if (report.dryRun) {
    const parts: string[] = [];
    if (report.command === 'install') {
      parts.push(`would install ${planSummary.newCount}`);
      if (planSummary.overwriteCount > 0) parts.push(`overwrite ${planSummary.overwriteCount}`);
    } else if (report.command === 'update') {
      parts.push(`would update ${summary.updated}`);
    } else {
      parts.push(`would remove ${summary.removed}`);
    }
    if (summary.skipped > 0) parts.push(`skipped ${summary.skipped}`);
    if (summary.conflict > 0) parts.push(`conflict ${summary.conflict}`);
    if (summary.failed > 0) parts.push(`failed ${summary.failed}`);
    lines.push(`Plan: ${parts.join(', ')}${planSummary.actionableCount === 0 && summary.conflict === 0 ? ' (no changes)' : ''}`);
  } else {
    const parts: string[] = [];
    if (report.command === 'install') {
      parts.push(`ok ${summary.installed + summary.updated}`, `skipped ${summary.skipped}`, `failed ${summary.failed}`, `conflict ${summary.conflict}`);
    } else if (report.command === 'update') {
      parts.push(`ok ${summary.updated}`, `skipped ${summary.skipped}`, `failed ${summary.failed}`, `conflict ${summary.conflict}`);
    } else {
      parts.push(`ok ${summary.removed}`, `skipped ${summary.skipped}`, `failed ${summary.failed}`, `conflict ${summary.conflict}`);
    }
    lines.push(`${title} ${report.ok ? 'complete' : 'finished'}: ${parts.join('  ')}`);
    if (report.errors.some((e) => e.code === 'E_CONFLICT' || e.code === 'E_INVALID_TARGET')) {
      lines.push('Unresolved conflicts found; see stderr for details.');
    }
  }
  return lines.join('\n');
}

/** Rows of a single skill for list text output. */
function installedDescription(rows: readonly ListRow[]): string {
  const existing = rows.filter((row) => row.status !== 'missing');
  if (existing.length === 0) return 'not installed';
  return existing
    .map((row) => `${row.dirDisplay}: ${listRowStatusText(row)}`)
    .join('; ');
}

/** Render list text grouped by group/skill. */
export function formatListText(
  snapshot: Snapshot,
  env: ScopeEnv,
  rows: readonly ListRow[],
  installedOnly: boolean,
): string {
  const lines: string[] = [];
  const title = `${scopeLabel(env.scope)}  (${env.scope === 'project' ? env.cwd : env.home})`;
  lines.push(title);
  lines.push('');

  let currentGroup: string | null = null;
  let shown = 0;
  for (const skill of snapshot.skills) {
    const skillRows = rows.filter((row) => row.skill === skill.name);
    const existing = skillRows.filter((row) => row.status !== 'missing');
    if (installedOnly && existing.length === 0) continue;
    if (skill.group !== currentGroup) {
      if (shown > 0) lines.push('');
      currentGroup = skill.group;
      lines.push(`[${skill.group}]`);
    }
    shown++;
    const marker = existing.length > 0 ? '+' : '-';
    lines.push(`  ${marker} ${skill.name.padEnd(26)} ${installedDescription(skillRows)}`);
  }

  if (shown === 0) {
    if (installedOnly) lines.push(`No skills from this repository are installed in ${scopeLabel(env.scope)} scope.`);
    else lines.push('Built-in snapshot contains no skills.');
  }
  return lines.join('\n');
}

export interface ListJsonItem {
  skill: string;
  group: string;
  agent: string;
  path: string;
  status: TargetStatus;
}

/** Build list JSON rows for the given locations (default: all known locations). */
export function listRowsToJson(rows: readonly ListRow[]): ListJsonItem[] {
  return rows.map((row) => ({
    skill: row.skill,
    group: row.group,
    agent: row.agent,
    path: row.displayPath,
    status: row.status,
  }));
}

export function buildListJson(
  rows: readonly ListRow[],
  scope: Scope,
): { schemaVersion: 1; command: 'list'; ok: boolean; dryRun: boolean; scope: Scope; results: ListJsonItem[]; errors: ErrorInfo[] } {
  return {
    schemaVersion: 1,
    command: 'list',
    ok: true,
    dryRun: false,
    scope,
    results: listRowsToJson(rows),
    errors: [],
  };
}

function toJsonResult(result: ResultItem): JsonResultItem {
  const item: JsonResultItem = {
    skill: result.skill,
    group: result.group,
    agent: result.agent,
    path: result.displayPath,
    action: result.action,
  };
  if (result.status) item.status = result.status;
  if (result.warning) item.warning = result.warning;
  return item;
}

export function buildReportJson(report: ExecutionReport): JsonOutput {
  return {
    schemaVersion: 1,
    command: report.command,
    ok: report.ok,
    dryRun: report.dryRun,
    scope: report.scope,
    results: report.results.map(toJsonResult),
    errors: report.errors.map((error) => ({ ...error })),
  };
}

export function buildErrorJson(options: {
  command: CommandName | 'unknown';
  dryRun?: boolean;
  scope: Scope;
  errors: readonly ErrorInfo[];
  results?: readonly JsonResultItem[];
}): JsonOutput {
  return {
    schemaVersion: 1,
    command: options.command,
    ok: false,
    dryRun: options.dryRun ?? false,
    scope: options.scope,
    results: [...(options.results ?? [])],
    errors: options.errors.map((error) => ({ ...error })),
  };
}

export function buildSelfJson(report: SelfUpdateReport, options: { dryRun: boolean; errors: readonly ErrorInfo[] }): JsonOutput {
  const output: JsonOutput = {
    schemaVersion: 1,
    command: 'update',
    ok: options.errors.length === 0,
    dryRun: options.dryRun,
    scope: 'global',
    results: [],
    errors: options.errors.map((error) => ({ ...error })),
    self: report,
  };
  return output;
}

/** Effective result status for a list row (for batch summaries). */
export function installedRows(rows: readonly ListRow[]): ListRow[] {
  return rows.filter((row) => row.status !== 'missing');
}

/** Summarize a skill's status across locations. */
export function skillStatusSummary(rows: readonly ListRow[]): SkillStatusSummary {
  return summarizeSkillStatus(rows);
}

export { ALL_LOCATION_KINDS };
export { formatSelfText } from './self-update.js';
export type { LocationKind };
