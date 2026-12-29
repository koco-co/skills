import { checkbox, confirm, select } from '@inquirer/prompts';
import {
  AGENT_DISPLAY_ORDER,
  AGENT_MAP,
  ALL_LOCATION_KINDS,
  isAgentDetected,
  type ScopeEnv,
} from './agents.js';
import { AppError, EXIT } from './errors.js';
import { buildListRows, diffSummaryText, invalidReasonText } from './status.js';
import type { AgentId, Plan, PlanItem, Snapshot } from './types.js';

/** Convert an @inquirer cancellation into our E_CANCELLED / exit 130 contract. */
function promptError(err: unknown): never {
  const name = (err as { name?: string } | null)?.name;
  const message = String((err as { message?: string } | null)?.message ?? '');
  if (name === 'ExitPromptError' || /force closed|SIGINT/i.test(message)) {
    throw new AppError('E_CANCELLED', '已取消操作，未写入任何文件', { exitCode: EXIT.INTERRUPTED });
  }
  throw err;
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    return promptError(err);
  }
}

/** Multi-select the agents to install to. Compat-only agents are informational. */
export async function promptAgentsForInstall(env: ScopeEnv): Promise<AgentId[]> {
  const choices = AGENT_DISPLAY_ORDER.map((id) => {
    if (id === 'universal') {
      return {
        name: `${AGENT_MAP.get(id)?.label ?? id}  .agents/skills（必装）`,
        value: id,
        checked: true,
        disabled: '必装，不可取消',
      };
    }
    if (id === 'claude') {
      const detected = isAgentDetected('claude', env);
      return {
        name: `claude  .claude/skills${detected ? '（已检测到 .claude/，默认选中）' : ''}`,
        value: id,
        checked: detected,
      };
    }
    return {
      name: `${id}  读取 .agents/skills，无需额外写入`,
      value: id,
      disabled: '读取 .agents/skills，无需额外写入',
    };
  });
  const selected = await guard(() =>
    checkbox<AgentId>({
      message: '选择要安装到的 Agent（universal 必装，claude 会额外写入 .claude/skills）',
      choices,
      pageSize: AGENT_DISPLAY_ORDER.length,
    }),
  );
  const ids = new Set<AgentId>(selected);
  ids.add('universal');
  return AGENT_DISPLAY_ORDER.filter((id) => ids.has(id));
}

/** Interactive skill picker for uninstall when `--skill` was not given. */
export async function promptUninstallSkills(snapshot: Snapshot, env: ScopeEnv): Promise<string[]> {
  const rows = buildListRows(snapshot, env, ALL_LOCATION_KINDS);
  const skills = snapshot.skills.filter((skill) =>
    rows.some(
      (row) => row.skill === skill.name && (row.status === 'same' || row.status === 'differs'),
    ),
  );
  if (skills.length === 0) return [];
  const choices = skills.map((skill, index) => {
    const locations = [
      ...new Set(
        rows
          .filter(
            (row) =>
              row.skill === skill.name && (row.status === 'same' || row.status === 'differs'),
          )
          .map((row) => row.dirDisplay),
      ),
    ];
    return {
      name: `${skill.name}  ${locations.join(' ')}`,
      value: skill.name,
      checked: index === 0,
    };
  });
  return guard(() =>
    checkbox<string>({
      message: '选择要卸载的 Skill',
      choices,
      required: true,
      pageSize: 12,
    }),
  );
}

function applySkip(item: PlanItem): void {
  item.action = 'skip';
  item.skippedConflict = true;
  item.skipReason = 'conflict-skipped';
}

function describeConflict(item: PlanItem): string {
  if (item.conflictCode === 'E_INVALID_TARGET') {
    return `无效目标（${invalidReasonText(item.invalidReason)}）`;
  }
  return item.counts ? diffSummaryText(item.counts) : '内容与内置版本不一致';
}

/**
 * Walk conflict items one by one. Resolved overwrites flip the item to an
 * actionable action; skips are recorded as user-skipped conflicts (exit 0).
 */
export async function promptConflicts(plan: Plan): Promise<'cancelled' | 'resolved'> {
  const label = plan.command === 'install' ? '安装' : plan.command === 'uninstall' ? '卸载' : '更新';
  let overwriteAll = false;
  let skipAll = false;
  for (const item of plan.items) {
    if (item.action !== 'conflict') continue;
    if (skipAll) {
      applySkip(item);
      continue;
    }
    const canOverwrite =
      plan.command === 'install' && item.status === 'differs' && item.conflictCode === 'E_CONFLICT';
    if (overwriteAll && canOverwrite) {
      item.action = 'install';
      item.overwrite = true;
      continue;
    }
    const choices: { name: string; value: string }[] = canOverwrite
      ? [
          { name: '跳过此项（保留原样）', value: 'skip' },
          { name: '覆盖此项', value: 'overwrite' },
          { name: '覆盖全部可覆盖冲突', value: 'overwrite-all' },
          { name: '跳过全部冲突项', value: 'skip-all' },
          { name: `取消本次${label}`, value: 'cancel' },
        ]
      : [
          { name: '跳过此项（保留原样）', value: 'skip' },
          { name: '跳过全部冲突项', value: 'skip-all' },
          { name: `取消本次${label}`, value: 'cancel' },
        ];
    const answer = await guard(() =>
      select<string>({
        message: `${item.skill}（${item.group}）→ ${item.displayPath}\n  ${describeConflict(item)}\n请选择处理方式`,
        choices,
      }),
    );
    if (answer === 'cancel') return 'cancelled';
    if (answer === 'skip') applySkip(item);
    else if (answer === 'overwrite' && canOverwrite) {
      item.action = 'install';
      item.overwrite = true;
    } else if (answer === 'overwrite-all' && canOverwrite) {
      overwriteAll = true;
      item.action = 'install';
      item.overwrite = true;
    } else if (answer === 'skip-all') {
      skipAll = true;
      applySkip(item);
    }
  }
  return 'resolved';
}

export async function promptConfirm(message: string, defaultValue = false): Promise<boolean> {
  return guard(() => confirm({ message, default: defaultValue }));
}

export async function promptHomeConfirm(): Promise<boolean> {
  return promptConfirm(
    '当前目录等于 $HOME，项目级与全局级将写入同一位置。仍要按项目级继续吗？',
    false,
  );
}

export async function promptInstallConfirm(_plan: Plan): Promise<boolean> {
  return promptConfirm('确认按以上计划继续安装吗？', false);
}

export async function promptUpdateConfirm(plan: Plan): Promise<boolean> {
  const count = plan.items.filter((item) => item.action === 'update').length;
  return promptConfirm(`确认更新以上 ${count} 项？更新会覆盖本地修改。`, false);
}

export async function promptUninstallConfirm(plan: Plan): Promise<boolean> {
  const count = plan.items.filter((item) => item.action === 'remove').length;
  return promptConfirm(`确认删除以上 ${count} 个目录？此操作不可恢复。`, false);
}

export async function promptExtraUninstallConfirm(items: readonly PlanItem[]): Promise<boolean> {
  const list = items
    .map((item) => `  - ${item.displayPath}（${item.counts ? diffSummaryText(item.counts) : '内容与内置版本不一致'}）`)
    .join('\n');
  return promptConfirm(
    `以下 ${items.length} 个目录的内容与内置版本不一致（可能包含本地修改或旧版本）：\n${list}\n确认仍要删除吗？`,
    false,
  );
}
