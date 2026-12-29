import { isAgentDetected } from '../../../agents.js';
import { EXIT } from '../../../errors.js';
import type { KeyEvent } from '../../keys.js';
import {
  clamp,
  enterMain,
  envForScope,
  exitIntent,
  helpBodyLineCount,
  isSkillCompatible,
  otherScope,
  reduceFilterInput,
  resultBodyLineCount,
  wrap,
} from '../helpers.js';
import { visibleListRows } from '../pickers.js';
import { MAIN_MENU_ACTIONS, MAIN_MENU_DIGITS, type TuiContext, type TuiState, type TuiTransition } from '../types.js';
import { activateMain } from './common.js';

type InfoState = Extract<
  TuiState,
  { kind: 'main' | 'list' | 'help' | 'version' | 'progress' | 'result' | 'notice' }
>;

export function reduceInfoFlow(state: InfoState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  switch (state.kind) {
    case 'main': {
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, MAIN_MENU_ACTIONS.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, MAIN_MENU_ACTIONS.length) } };
      }
      if (key.name === 'char' && key.ch !== undefined) {
        if (key.ch === 'q' || key.ch === 'Q') return exitIntent(EXIT.OK);
        const digitIndex = MAIN_MENU_DIGITS[key.ch];
        if (digitIndex !== undefined) return activateMain(MAIN_MENU_ACTIONS[digitIndex]!, ctx);
        return { state };
      }
      if (key.name === 'escape') return exitIntent(EXIT.OK);
      if (key.name === 'enter' || key.name === 'space') {
        const action = MAIN_MENU_ACTIONS[state.cursor] ?? 'quit';
        return activateMain(action, ctx);
      }
      return { state };
    }

    case 'list': {
      const rows = visibleListRows(state, ctx);
      if (state.filterActive) {
        return { state: reduceFilterInput(state, key, () => visibleListRows(state, ctx).length) };
      }
      if (key.name === 'tab') {
        return { state: { ...state, scope: otherScope(state.scope), cursor: 0 } };
      }
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: wrap(state.cursor, -1, rows.length) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: wrap(state.cursor, 1, rows.length) } };
      }
      if (key.name === 'char' && key.ch === '/') {
        return { state: { ...state, filterActive: true, cursor: 0 } };
      }
      if (key.name === 'char' && (key.ch === 'd' || key.ch === 'D')) {
        return { state: { ...state, detailOpen: !state.detailOpen } };
      }
      if (key.name === 'escape') {
        if (state.detailOpen) return { state: { ...state, detailOpen: false } };
        if (state.filterText !== '') return { state: { ...state, filterText: '', cursor: 0 } };
        return enterMain();
      }
      if (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q')) return enterMain();
      if (key.name === 'enter' || (key.name === 'char' && (key.ch === 'i' || key.ch === 'I'))) {
        const row = rows[clamp(state.cursor, rows.length)];
        if (!row) return { state };
        let selectedSkills: string[];
        if (row.kind === 'group') {
          const compat = row.entries
            .map((entry) => entry.skill)
            .filter((skill) => isSkillCompatible(skill, ctx.platform))
            .map((skill) => skill.name);
          selectedSkills = compat.length > 0 ? compat : row.entries.map((entry) => entry.skill.name);
        } else {
          selectedSkills = [row.entry.skill.name];
        }
        const env = envForScope(ctx, state.scope);
        return {
          state: {
            kind: 'install-agents',
            scope: state.scope,
            cursor: 0,
            claudeSelected: isAgentDetected('claude', env),
            filterText: '',
            filterActive: false,
            selectedSkills,
            skillCursor: 0,
            skillFilterText: '',
            skillFilterActive: false,
            backToList: state,
          },
        };
      }
      return { state };
    }

    case 'help': {
      const maxOffset = Math.max(0, helpBodyLineCount(ctx.columns) - 1);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: Math.max(0, state.cursor - 1) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: Math.min(maxOffset, state.cursor + 1) } };
      }
      if (key.name === 'pageup') return { state: { ...state, cursor: Math.max(0, state.cursor - 10) } };
      if (key.name === 'pagedown') return { state: { ...state, cursor: Math.min(maxOffset, state.cursor + 10) } };
      if (key.name === 'enter' || key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'version': {
      if (key.name === 'enter' || key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return enterMain();
      }
      return { state };
    }

    case 'progress': {
      // Only Ctrl+C (handled above) is meaningful while executing.
      return { state };
    }

    case 'result': {
      const maxOffset = Math.max(0, resultBodyLineCount(state.report) - 1);
      if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) {
        return { state: { ...state, cursor: Math.max(0, state.cursor - 1) } };
      }
      if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) {
        return { state: { ...state, cursor: Math.min(maxOffset, state.cursor + 1) } };
      }
      if (key.name === 'enter') return enterMain();
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return { state, intent: { type: 'exit', code: state.report.exitCode } };
      }
      return { state };
    }

    case 'notice': {
      if (key.name === 'enter') return enterMain();
      if (key.name === 'escape' || (key.name === 'char' && (key.ch === 'q' || key.ch === 'Q'))) {
        return exitIntent(state.exitCode);
      }
      return { state };
    }

    default:
      return { state };
  }
}
