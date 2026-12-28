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
  return scope === 'project' ? '项目级' : '全局级';
}

export function statusLabel(status: TargetStatus): string {
  switch (status) {
    case 'missing':
      return '未安装';
    case 'same':
      return '最新';
    case 'differs':
      return '有差异';
    case 'invalid':
      return '无效';
  }
}

export function listRowStatusText(row: ListRow): string {
  switch (row.status) {
    case 'missing':
      return '未安装';
    case 'same':
      return '最新';
    case 'differs': {
      const diff = diffSummaryText(row.counts);
      return diff ? `有差异（${diff}）` : '有差异';
    }
    case 'invalid':
      return `无效（${invalidReasonText(row.reason)}）`;
  }
}

export function summarizeResultsLabel(summary: ResultSummary): string {
  const parts: string[] = [];
  if (summary.installed > 0) parts.push(`已安装 ${summary.installed}`);
  if (summary.updated > 0) parts.push(`已更新 ${summary.updated}`);
  if (summary.removed > 0) parts.push(`已删除 ${summary.removed}`);
  if (summary.skipped > 0) parts.push(`跳过 ${summary.skipped}`);
  if (summary.conflict > 0) parts.push(`冲突 ${summary.conflict}`);
  if (summary.failed > 0) parts.push(`失败 ${summary.failed}`);
  return parts.length > 0 ? parts.join('，') : '无变更';
}

/** Human-readable one-line error (skill/path/code/reason). */
export function formatErrorLine(error: ErrorInfo, kind: 'error' | 'conflict' = 'error'): string {
  const tag = kind === 'conflict' ? '[冲突]' : '[失败]';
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
        marker = dryRun ? '+' : '+';
        details.push(dryRun ? '将安装' : '已安装');
        if (item.overwrite) details.push('覆盖');
        break;
      case 'updated':
        marker = '~';
        details.push(dryRun ? '将更新' : '已更新');
        break;
      case 'removed':
        marker = '-';
        details.push(dryRun ? '将删除' : '已删除');
        break;
      case 'skipped':
        marker = '=';
        if (item.skippedConflict) {
          details.push('已跳过冲突');
        } else if (item.skipReason === 'already-current') {
          details.push('已是最新，跳过');
        } else if (item.skipReason === 'preflight-aborted') {
          details.push('预检失败，未执行');
        } else {
          details.push('跳过');
        }
        break;
      case 'conflict':
        marker = '!';
        details.push('冲突');
        if (result.error) details.push(`${result.error.code}: ${result.error.message}`);
        break;
      case 'failed':
        marker = 'x';
        details.push('失败');
        if (result.error) details.push(`${result.error.code}: ${result.error.message}`);
        break;
    }
  } else {
    switch (item.action) {
      case 'install':
        marker = '+';
        details.push(dryRun ? '将安装' : '安装');
        if (item.overwrite) details.push('覆盖');
        break;
      case 'update':
        marker = '~';
        details.push(dryRun ? '将更新' : '更新');
        break;
      case 'remove':
        marker = '-';
        details.push(dryRun ? '将删除' : '删除');
        break;
      case 'skip':
        marker = '=';
        details.push('已是最新，跳过');
        break;
      case 'conflict':
        marker = '!';
        details.push('冲突');
        if (item.conflictCode) details.push(`${item.conflictCode}: ${item.conflictMessage ?? '目标冲突'}`);
        break;
    }
  }
  if (item.status === 'differs' && item.counts && (item.action === 'install' || item.action === 'update' || item.action === 'remove')) {
    const diff = diffSummaryText(item.counts);
    if (diff && !details.some((d) => d.includes('改 '))) details.push(diff);
  }
  return `  ${marker} ${name} -> ${path}  (${details.join('；')})`;
}

/** Render a plan preview (before execution / interactive confirmation). */
export function formatPlanPreviewText(plan: Plan): string {
  const lines: string[] = [];
  const title = plan.command === 'install' ? '安装' : plan.command === 'uninstall' ? '卸载' : '更新';
  lines.push(`${title}计划`);
  lines.push(`作用域: ${scopeLabel(plan.scope)}  (${plan.root})`);
  lines.push('');
  if (plan.items.length === 0) {
    if (plan.command === 'update') lines.push('所有已安装 Skill 均与内置版本一致（或尚未安装）。');
    else if (plan.command === 'uninstall') lines.push('没有可卸载的 Skill。');
    else lines.push('没有需要处理的 Skill。');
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
      `合计: ${summary.skillCount} 个 Skill，计划写入 ${summary.actionableCount} 项（新增 ${summary.newCount}，覆盖 ${summary.overwriteCount}），相同跳过 ${summary.sameSkipCount}，冲突 ${summary.conflictCount}`,
    );
  } else if (plan.command === 'uninstall') {
    lines.push(`合计: 计划删除 ${summary.removeCount} 项，冲突 ${summary.conflictCount}`);
  } else {
    lines.push(`合计: 计划更新 ${summary.updateCount} 项`);
  }
  return lines.join('\n');
}

/** Render a human-readable text report for install/uninstall/update. */
export function formatReportText(report: ExecutionReport): string {
  const lines: string[] = [];
  const plan = report.plan;
  const title = report.command === 'install' ? '安装' : report.command === 'uninstall' ? '卸载' : '更新';
  lines.push(`${title}${report.dryRun ? '计划（dry-run，不写入磁盘）' : '结果'}`);
  lines.push(`作用域: ${scopeLabel(report.scope)}  (${plan.root})`);
  lines.push('');

  if (plan.items.length === 0) {
    if (report.command === 'uninstall') lines.push('没有可卸载的 Skill。');
    else if (report.command === 'update') lines.push('没有可更新的 Skill（未安装或内容一致）。');
    else lines.push('没有需要处理的 Skill。');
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
      parts.push(`将安装 ${summary.installed}`);
      if (planSummary.overwriteCount > 0) parts.push(`覆盖 ${planSummary.overwriteCount}`);
    } else if (report.command === 'update') {
      parts.push(`将更新 ${summary.updated}`);
    } else {
      parts.push(`将删除 ${summary.removed}`);
    }
    if (summary.skipped > 0) parts.push(`跳过 ${summary.skipped}`);
    if (summary.conflict > 0) parts.push(`冲突 ${summary.conflict}`);
    if (summary.failed > 0) parts.push(`失败 ${summary.failed}`);
    lines.push(`计划: ${parts.join('，')}${planSummary.actionableCount === 0 && summary.conflict === 0 ? '（无需变更）' : ''}`);
  } else {
    const parts: string[] = [];
    if (report.command === 'install') {
      parts.push(`成功 ${summary.installed + summary.updated}`, `跳过 ${summary.skipped}`, `失败 ${summary.failed}`, `冲突 ${summary.conflict}`);
    } else if (report.command === 'update') {
      parts.push(`成功 ${summary.updated}`, `跳过 ${summary.skipped}`, `失败 ${summary.failed}`, `冲突 ${summary.conflict}`);
    } else {
      parts.push(`成功 ${summary.removed}`, `跳过 ${summary.skipped}`, `失败 ${summary.failed}`, `冲突 ${summary.conflict}`);
    }
    lines.push(`${title}${report.ok ? '完成' : '结束'}: ${parts.join('  ')}`);
    if (report.errors.some((e) => e.code === 'E_CONFLICT' || e.code === 'E_INVALID_TARGET')) {
      // Non-interactive unresolved conflicts: append a hint (the detailed error lines go to stderr).
      lines.push('存在未处理的冲突，详见 stderr 输出。');
    }
  }
  return lines.join('\n');
}

/** Rows of a single skill for list text output. */
function installedDescription(rows: readonly ListRow[]): string {
  const existing = rows.filter((row) => row.status !== 'missing');
  if (existing.length === 0) return '未安装';
  return existing
    .map((row) => `${row.dirDisplay}: ${listRowStatusText(row)}`)
    .join('；');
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
    if (installedOnly) lines.push(`当前${scopeLabel(env.scope)}未安装本仓库的 Skill。`);
    else lines.push('内置快照中没有 Skill。');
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
