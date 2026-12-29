import { canonicalKinds } from '../../../agents.js';
import type { Plan } from '../../../types.js';
import type { KeyEvent } from '../../keys.js';
import {
  enterMain,
  moveScroll,
  noticeFromError,
  orderedSelection,
  otherScope,
  reduceFilterInput,
  uninstallExtraLineCount,
  uninstallPreviewLineCount,
  wrap,
} from '../helpers.js';
import {
  uninstallChoices,
  uninstallLocationKinds,
  visibleUninstallChoices,
} from '../pickers.js';
import {
  applyConflictChoice,
  nextConflictIndex,
  uninstallConflictOptions,
  uninstallPreviewFor,
} from '../plans.js';
import type { TuiContext, TuiState, TuiTransition } from '../types.js';
import { enterUninstallScope, reduceScopeCursor } from './common.js';

type UninstallState = Extract<
  TuiState,
  {
    kind:
      | 'uninstall-scope'
      | 'uninstall-skills'
      | 'uninstall-locations'
      | 'uninstall-preview'
      | 'uninstall-conflict'
      | 'uninstall-extra';
  }
>;

export function reduceUninstallFlow(state: UninstallState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  switch (state.kind) {
    case 'uninstall-scope': {
      const next = reduceScopeCursor(state, key);
      if (next !== null) return { state: { ...state, cursor: next } };
      if (key.name === 'enter' || key.name === 'space') return enterUninstallScope(state, ctx);
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'uninstall-skills': {
      const visible = visibleUninstallChoices(state, ctx);
      const allChoices = uninstallChoices(ctx, state.scope);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleUninstallChoices(state, ctx).length) };
      }
      const backToScope = (): TuiTransition => ({
        state: {
          kind: 'uninstall-scope',
          cursor: state.scope === 'global' ? 1 : 0,
          resumeSkills: state.selected,
        },
      });
      if (key.name === 'tab') {
        const scope = otherScope(state.scope);
        const choices = uninstallChoices(ctx, scope);
        return {
          state: {
            kind: 'uninstall-skills',
            scope,
            cursor: 0,
            selected: choices.length > 0 ? [choices[0]!.skill.name] : [],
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
        if (allChoices.length === 0) return { state: base };
        const ordered = orderedSelection(ctx, state.selected);
        if (ordered.length === 0) return { state: { ...state, hint: 'Select at least 1 skill' } };
        const kinds = uninstallLocationKinds(ctx, state.scope, ordered);
        return {
          state: {
            kind: 'uninstall-locations',
            scope: state.scope,
            cursor: 0,
            selectedKinds: kinds,
            skillNames: ordered,
            backSkillCursor: state.cursor,
            backSkillFilterText: state.filterText,
            backSkillFilterActive: state.filterActive,
          },
        };
      }
      return { state: base };
    }

    case 'uninstall-locations': {
      const kinds = uninstallLocationKinds(ctx, state.scope, state.skillNames);
      const base = state.hint !== undefined ? { ...state, hint: undefined } : state;
      const backToSkills = (): TuiTransition => ({
        state: {
          kind: 'uninstall-skills',
          scope: state.scope,
          cursor: state.backSkillCursor,
          selected: state.skillNames,
          filterText: state.backSkillFilterText,
          filterActive: state.backSkillFilterActive,
        },
      });
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...base, cursor: wrap(state.cursor, -1, kinds.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...base, cursor: wrap(state.cursor, 1, kinds.length) } };
      }
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return backToSkills();
      }
      if (key.name === 'space') {
        const kind = kinds[state.cursor];
        if (!kind) return { state: base };
        const selectedKinds = state.selectedKinds.includes(kind)
          ? state.selectedKinds.filter((k) => k !== kind)
          : [...state.selectedKinds, kind];
        return { state: { ...base, selectedKinds } };
      }
      if (key.name === 'char' && (key.ch === 'a' || key.ch === 'A')) {
        return { state: { ...base, selectedKinds: kinds } };
      }
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N')) {
        return { state: { ...base, selectedKinds: [] } };
      }
      if (key.name === 'enter') {
        const chosen = canonicalKinds(state.selectedKinds.filter((kind) => kinds.includes(kind)));
        if (chosen.length === 0) return { state: { ...state, hint: 'Select at least 1 location' } };
        let plan: Plan;
        try {
          plan = uninstallPreviewFor(ctx, state.scope, state.skillNames, chosen);
        } catch (err) {
          return { state: noticeFromError(err, ctx.debug) };
        }
        return {
          state: {
            kind: 'uninstall-preview',
            plan,
            cursor: 0,
            selectedKinds: chosen,
            skillNames: state.skillNames,
            backSkillCursor: state.backSkillCursor,
            backSkillFilterText: state.backSkillFilterText,
            backSkillFilterActive: state.backSkillFilterActive,
          },
        };
      }
      return { state: base };
    }

    case 'uninstall-preview': {
      const count = uninstallPreviewLineCount(state.plan);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: moveScroll(state.cursor, -8, count) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: moveScroll(state.cursor, 8, count) } };
      const backToLocations = (): TuiTransition => ({
        state: {
          kind: 'uninstall-locations',
          scope: state.plan.scope,
          cursor: 0,
          selectedKinds: state.selectedKinds,
          skillNames: state.skillNames,
          backSkillCursor: state.backSkillCursor,
          backSkillFilterText: state.backSkillFilterText,
          backSkillFilterActive: state.backSkillFilterActive,
        },
      });
      if (key.name === 'enter' || key.name === 'escape') return backToLocations();
      if (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q')) {
        return backToLocations();
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        const conflict = nextConflictIndex(state.plan, 0);
        if (conflict !== -1) {
          return { state: { kind: 'uninstall-conflict', plan: state.plan, conflictIndex: conflict, cursor: 0, back: state } };
        }
        if (state.plan.items.some((item) => item.action === 'remove' && item.requiresExtraConfirm)) {
          return { state: { kind: 'uninstall-extra', plan: state.plan, cursor: 0, back: state } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'uninstall-conflict': {
      const item = state.plan.items[state.conflictIndex];
      if (!item) return { state: state.back };
      const options = uninstallConflictOptions(Boolean(ctx.singleFlow));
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
        if (next !== -1) {
          return { state: { kind: 'uninstall-conflict', plan: state.plan, conflictIndex: next, cursor: 0, back: state.back } };
        }
        if (state.plan.items.some((it) => it.action === 'remove' && it.requiresExtraConfirm)) {
          return { state: { kind: 'uninstall-extra', plan: state.plan, cursor: 0, back: state.back } };
        }
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

    case 'uninstall-extra': {
      const count = uninstallExtraLineCount(state.plan);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, -1, count) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: moveScroll(state.cursor, 1, count) } };
      }
      // `[y/N]` defaults to No: only an explicit y/Y confirms; Enter, N, Esc and q all return to the preview.
      if (
        key.name === 'escape' ||
        key.name === 'enter' ||
        (key.name === 'char' && (key.ch === 'n' || key.ch === 'N' || key.ch === 'q' || key.ch === 'Q'))
      ) {
        return { state: state.back };
      }
      if (key.name === 'char' && (key.ch === 'y' || key.ch === 'Y')) {
        return { state, intent: { type: 'execute', plan: state.plan } };
      }
      return { state };
    }

  }
}
