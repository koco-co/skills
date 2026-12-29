import type { Plan } from '../../../types.js';
import type { KeyEvent } from '../../keys.js';
import {
  enterMain,
  groupedPlanLineCount,
  moveScroll,
  noticeFromError,
  orderedSelection,
  otherScope,
  reduceFilterInput,
  wrap,
} from '../helpers.js';
import { updateChoices, visibleUpdateChoices } from '../pickers.js';
import { updatePreviewFor } from '../plans.js';
import type { TuiContext, TuiState, TuiTransition } from '../types.js';
import { enterUpdateScope, reduceScopeCursor } from './common.js';

type UpdateState = Extract<
  TuiState,
  { kind: 'update-scope' | 'update-skills' | 'update-preview' }
>;

export function reduceUpdateFlow(state: UpdateState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  switch (state.kind) {
    case 'update-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterUpdateScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'update-skills': {
      const visible = visibleUpdateChoices(state, ctx);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleUpdateChoices(state, ctx).length) };
      }
      const backToScope = (): TuiTransition => ({
        state: {
          kind: 'update-scope',
          cursor: state.scope === 'global' ? 1 : 0,
          resumeSkills: state.selected,
        },
      });
      if (key.name === 'tab') {
        const scope = otherScope(state.scope);
        const choices = updateChoices(ctx, scope);
        return {
          state: {
            kind: 'update-skills',
            scope,
            cursor: 0,
            selected: choices.map((choice) => choice.skill.name),
            filterText: '',
            filterActive: false,
            detailOpen: false,
          },
        };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, visible.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, visible.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...base, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...base, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape') {
        if (state.detailOpen) return { state: { ...base, detailOpen: false } };
        if (state.filterText !== '') return { state: { ...base, filterText: '', cursor: 0 } };
        return backToScope();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return backToScope();
      if (key.name === 'space') {
        const target = visible[state.cursor]?.skill.name;
        if (target === undefined) return { state: base };
        const selected = state.selected.includes(target)
          ? state.selected.filter((name) => name !== target)
          : [...state.selected, target];
        return { state: { ...base, selected } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        const selected = new Set(state.selected);
        for (const choice of visible) selected.add(choice.skill.name);
        return { state: { ...base, selected: [...selected] } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        const visibleNames = new Set(visible.map((choice) => choice.skill.name));
        return { state: { ...base, selected: state.selected.filter((name) => !visibleNames.has(name)) } };
      }
      if (key.name === 'enter') {
        const ordered = orderedSelection(ctx, state.selected);
        if (ordered.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        let plan: Plan;
        try {
          plan = updatePreviewFor(ctx, state.scope, ordered);
        } catch (err) {
          return { state: noticeFromError(err, ctx.debug) };
        }
        return {
          state: {
            kind: 'update-preview',
            plan,
            cursor: 0,
            verbose: true,
            skillSelected: state.selected,
            skillCursor: state.cursor,
            skillFilterText: state.filterText,
            skillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'update-preview': {
      const count = state.verbose ? groupedPlanLineCount(state.plan) : state.plan.items.length;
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
      const backToSkills = (): TuiTransition => ({
        state: {
          kind: 'update-skills',
          scope: state.plan.scope,
          cursor: state.skillCursor,
          selected: state.skillSelected,
          filterText: state.skillFilterText,
          filterActive: state.skillFilterActive,
        },
      });
      if (key.name === 'enter' || key.name === 'escape') return backToSkills();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToSkills();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

  }
}
