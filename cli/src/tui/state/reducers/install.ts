import { isAgentDetected } from '../../../agents.js';
import type { Plan } from '../../../types.js';
import type { KeyEvent } from '../../keys.js';
import {
  clamp,
  enterMain,
  envForScope,
  isAgentLocked,
  isSkillCompatible,
  moveScroll,
  noticeFromError,
  noticeState,
  orderedSelection,
  otherScope,
  reduceFilterInput,
  selectedAgentIds,
  visibleAgents,
  wrap,
} from '../helpers.js';
import { visibleInstallSkillRows } from '../pickers.js';
import {
  applyConflictChoice,
  conflictOptionsFor,
  installPreviewFor,
  nextConflictIndex,
} from '../plans.js';
import type { TuiContext, TuiState, TuiTransition } from '../types.js';
import { enterInstallScope, reduceScopeCursor } from './common.js';

type InstallState = Extract<
  TuiState,
  { kind: 'install-scope' | 'install-skills' | 'install-agents' | 'install-preview' | 'install-conflict' }
>;

export function reduceInstallFlow(state: InstallState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  switch (state.kind) {
    case 'install-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterInstallScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'install-skills': {
      const rows = visibleInstallSkillRows(state, ctx);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        const filtered = reduceFilterInput(state, key, () => visibleInstallSkillRows(state, ctx).length);
        return { state: filtered };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, rows.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, rows.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...base, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        if (key.name === 'escape' && state.detailOpen) {
          return { state: { ...base, detailOpen: false } };
        }
        if (key.name === 'escape' && state.filterText !== '') {
          return { state: { ...base, filterText: '', cursor: 0 } };
        }
        return {
          state: {
            kind: 'install-scope',
            cursor: state.scope === 'global' ? 1 : 0,
            resumeSkills: state.selected,
            resumeClaudeSelected: state.claudeSelected,
          },
        };
      }
      if (key.name === 'space') {
        const row = rows[state.cursor];
        if (!row) return { state: base };
        const selected = new Set(state.selected);
        if (row.kind === 'group') {
          const allSelected = row.skills.every((skill) => selected.has(skill.name));
          for (const skill of row.skills) {
            if (allSelected) selected.delete(skill.name);
            else selected.add(skill.name);
          }
        } else if (selected.has(row.skill.name)) {
          selected.delete(row.skill.name);
        } else {
          selected.add(row.skill.name);
        }
        return { state: { ...base, selected: orderedSelection(ctx, [...selected]) } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const selected = new Set(state.selected);
        for (const row of rows) if (row.kind === 'skill') selected.add(row.skill.name);
        return { state: { ...base, selected: orderedSelection(ctx, [...selected]) } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const visibleNames = new Set(rows.filter((r) => r.kind === 'skill').map((r) => r.skill.name));
        return { state: { ...base, selected: state.selected.filter((name) => !visibleNames.has(name)) } };
      }
      if (key.name === 'enter') {
        if (state.selected.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        const agents = visibleAgents(state.agentFilterText);
        return {
          state: {
            kind: 'install-agents',
            scope: state.scope,
            cursor: clamp(state.agentCursor, agents.length),
            claudeSelected: state.claudeSelected,
            filterText: state.agentFilterText,
            filterActive: state.agentFilterActive,
            selectedSkills: state.selected,
            skillCursor: state.cursor,
            skillFilterText: state.filterText,
            skillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'install-agents': {
      const visible = visibleAgents(state.filterText);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        const filtered = reduceFilterInput(state, key, () => visibleAgents(state.filterText).length);
        return { state: filtered };
      }
      const backToSkills = (): TuiTransition => {
        if (state.backToList) return { state: state.backToList };
        return {
          state: {
            kind: 'install-skills',
            scope: state.scope,
            cursor: state.skillCursor,
            selected: state.selectedSkills,
            filterText: state.skillFilterText,
            filterActive: state.skillFilterActive,
            agentCursor: state.cursor,
            claudeSelected: state.claudeSelected,
            agentFilterText: state.filterText,
            agentFilterActive: state.filterActive,
          },
        };
      };
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, visible.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, visible.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'escape') {
        if (state.filterText !== '') return { state: { ...base, filterText: '', cursor: 0 } };
        return backToSkills();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return backToSkills();
      if (key.name === 'space') {
        const target = visible[state.cursor];
        if (target === undefined || isAgentLocked(target)) return { state: base };
        return { state: { ...base, claudeSelected: !state.claudeSelected } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const canSelectClaude = visible.includes('claude');
        return { state: { ...base, claudeSelected: canSelectClaude ? true : state.claudeSelected } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const claudeVisible = visible.includes('claude');
        return { state: { ...base, claudeSelected: claudeVisible ? false : state.claudeSelected } };
      }
      if (key.name === 'enter') {
        let plan: Plan;
        try {
          plan = installPreviewFor(ctx, state.scope, state.selectedSkills, state.claudeSelected);
        } catch (err) {
          return { state: noticeFromError(err) };
        }
        return {
          state: {
            kind: 'install-preview',
            plan,
            cursor: 0,
            verbose: true,
            skillCursor: state.skillCursor,
            skillSelected: state.selectedSkills,
            skillFilterText: state.skillFilterText,
            skillFilterActive: state.skillFilterActive,
            agentCursor: state.cursor,
            claudeSelected: state.claudeSelected,
            agentFilterText: state.filterText,
            agentFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'install-preview': {
      const count = state.plan.items.length;
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: moveScroll(state.cursor, -8, count) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: moveScroll(state.cursor, 8, count) } };
      if (key.name === 'char' && (key.ch === 'v' || key.ch === 'V')) {
        return { state: { ...state, verbose: !state.verbose } };
      }
      const backToAgents = (): TuiTransition => {
        const agents = visibleAgents(state.agentFilterText);
        return {
          state: {
            kind: 'install-agents',
            scope: state.plan.scope,
            cursor: clamp(state.agentCursor, agents.length),
            claudeSelected: state.claudeSelected,
            filterText: state.agentFilterText,
            filterActive: state.agentFilterActive,
            selectedSkills: state.skillSelected,
            skillCursor: state.skillCursor,
            skillFilterText: state.skillFilterText,
            skillFilterActive: state.skillFilterActive,
          },
        };
      };
      if (key.name === 'enter' || key.name === 'escape') return backToAgents();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToAgents();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        const conflict = nextConflictIndex(state.plan, 0);
        if (conflict !== -1) {
          return { state: { kind: 'install-conflict', plan: state.plan, conflictIndex: conflict, cursor: 0, back: state } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'install-conflict': {
      const item = state.plan.items[state.conflictIndex];
      if (!item) return { state: state.back };
      const options = conflictOptionsFor(item);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, options.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, options.length) } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return { state: state.back };
      }
      if (key.name === 'enter' || key.name === 'space') {
        const choice = options[state.cursor]?.value ?? 'cancel';
        if (choice === 'cancel') return enterMain();
        applyConflictChoice(state.plan, state.conflictIndex, choice);
        const next = nextConflictIndex(state.plan, state.conflictIndex + 1);
        if (next === -1) return { state, intent: { type: 'execute', plan: state.plan } };
        return { state: { kind: 'install-conflict', plan: state.plan, conflictIndex: next, cursor: 0, back: state.back } };
      }
      return { state };
    }

  }
}
