import { buildInstallPlan, buildUninstallPlan, buildUpdatePlan } from '../../plan.js';
import type { LocationKind, Plan, PlanItem, Scope } from '../../types.js';
import { envForScope, orderedSelection, selectedAgentIds } from './helpers.js';
import type { ConflictChoice, TuiContext } from './types.js';

/** Options shown for a conflict item. Invalid targets are never overwritable. */
export function conflictOptionsFor(
  item: PlanItem,
  singleFlow = false,
): Array<{ value: ConflictChoice; label: string }> {
  const cancelLabel = singleFlow ? 'Cancel install' : 'Cancel and return to menu';
  const overwritable = item.status === 'differs' && item.conflictCode === 'E_CONFLICT';
  if (overwritable) {
    return [
      { value: 'skip', label: 'Skip this item' },
      { value: 'overwrite', label: 'Overwrite this item' },
      { value: 'overwrite-all', label: 'Overwrite all conflicts' },
      { value: 'skip-all', label: 'Skip all conflicts' },
      { value: 'cancel', label: cancelLabel },
    ];
  }
  return [
    { value: 'skip', label: 'Skip this item' },
    { value: 'skip-all', label: 'Skip all conflicts' },
    { value: 'cancel', label: cancelLabel },
  ];
}

export function uninstallConflictOptions(
  singleFlow = false,
): Array<{ value: ConflictChoice; label: string }> {
  return [
    { value: 'skip', label: 'Skip this item' },
    { value: 'skip-all', label: 'Skip all conflicts' },
    { value: 'cancel', label: singleFlow ? 'Cancel uninstall' : 'Cancel and return to menu' },
  ];
}

export function nextConflictIndex(plan: Plan, from: number): number {
  for (let i = Math.max(0, from); i < plan.items.length; i += 1) {
    if (plan.items[i]?.action === 'conflict') return i;
  }
  return -1;
}

export function markSkipped(item: PlanItem): void {
  item.action = 'skip';
  item.overwrite = false;
  item.skippedConflict = true;
  item.skipReason = 'conflict-skipped';
}

/** Apply an interactive conflict decision to the plan in place. */
export function applyConflictChoice(plan: Plan, index: number, choice: ConflictChoice): void {
  const item = plan.items[index];
  if (!item || choice === 'cancel') return;
  if (choice === 'skip') {
    markSkipped(item);
    return;
  }
  if (choice === 'overwrite') {
    if (item.action === 'conflict' && item.status === 'differs' && item.conflictCode === 'E_CONFLICT') {
      item.action = 'install';
      item.overwrite = true;
    }
    return;
  }
  if (choice === 'skip-all') {
    for (let i = index; i < plan.items.length; i += 1) {
      const it = plan.items[i];
      if (it && it.action === 'conflict') markSkipped(it);
    }
    return;
  }
  // overwrite-all: only overwrite conflicts that are safe to overwrite (differs).
  for (let i = index; i < plan.items.length; i += 1) {
    const it = plan.items[i];
    if (!it || it.action !== 'conflict') continue;
    if (it.status === 'differs' && it.conflictCode === 'E_CONFLICT') {
      it.action = 'install';
      it.overwrite = true;
    }
  }
}

export function installPreviewFor(
  ctx: TuiContext,
  scope: Scope,
  skillNames: readonly string[],
  claudeSelected: boolean,
): Plan {
  const env = envForScope(ctx, scope);
  return buildInstallPlan({
    snapshot: ctx.snapshot,
    env,
    force: Boolean(ctx.force),
    interactive: true,
    agentIds: selectedAgentIds(claudeSelected),
    skillNames: orderedSelection(ctx, skillNames),
  });
}

export function uninstallPreviewFor(
  ctx: TuiContext,
  scope: Scope,
  skillNames: readonly string[],
  locationKinds: readonly LocationKind[],
): Plan {
  const env = envForScope(ctx, scope);
  return buildUninstallPlan({
    snapshot: ctx.snapshot,
    env,
    force: Boolean(ctx.force),
    interactive: true,
    agentIds: null,
    skillNames: orderedSelection(ctx, skillNames),
    locationKinds,
  });
}

export function updatePreviewFor(ctx: TuiContext, scope: Scope, skillNames: readonly string[]): Plan {
  const env = envForScope(ctx, scope);
  return buildUpdatePlan({
    snapshot: ctx.snapshot,
    env,
    interactive: true,
    agentIds: null,
    skillNames: orderedSelection(ctx, skillNames),
  });
}
