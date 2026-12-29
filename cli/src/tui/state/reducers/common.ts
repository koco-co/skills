import {
  ALL_LOCATION_KINDS,
  isAgentDetected,
} from '../../../agents.js';
import { EXIT } from '../../../errors.js';
import type { Scope } from '../../../types.js';
import type { KeyEvent } from '../../keys.js';
import {
  defaultInstallSelection,
  enterMain,
  envForScope,
  exitIntent,
  noticeFromError,
  noticeState,
  orderedSelection,
  wrap,
} from '../helpers.js';
import { buildListEntries, uninstallChoices, updateChoices } from '../pickers.js';
import type { MainMenuAction, TuiContext, TuiState, TuiTransition } from '../types.js';

export function activateMain(action: MainMenuAction, _ctx: TuiContext): TuiTransition {
  switch (action) {
    case 'install':
      return { state: { kind: 'install-scope', cursor: 0 } };
    case 'uninstall':
      return { state: { kind: 'uninstall-scope', cursor: 0 } };
    case 'update':
      return { state: { kind: 'update-scope', cursor: 0 } };
    case 'list':
      return {
        state: { kind: 'list', scope: 'project', cursor: 0, filterText: '', filterActive: false, detailOpen: false },
      };
    case 'help':
      return { state: { kind: 'help', cursor: 0 } };
    case 'version':
      return { state: { kind: 'version' } };
    case 'quit':
      return exitIntent(EXIT.OK);
  }
}

export function reduceScopeCursor(state: { cursor: number }, key: KeyEvent): number | null {
  if (key.name === 'up' || (key.name === 'char' && key.ch === 'k')) return wrap(state.cursor, -1, 2);
  if (key.name === 'down' || (key.name === 'char' && key.ch === 'j')) return wrap(state.cursor, 1, 2);
  return null;
}

export function enterInstallScope(state: Extract<TuiState, { kind: 'install-scope' }>, ctx: TuiContext): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const env = envForScope(ctx, scope);
  const resumeSelected = state.resumeSkills ? orderedSelection(ctx, state.resumeSkills) : [];
  const selected = resumeSelected.length > 0 ? resumeSelected : defaultInstallSelection(ctx);
  const claudeSelected =
    state.resumeClaudeSelected ?? isAgentDetected('claude', env);
  return {
    state: {
      kind: 'install-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
      detailOpen: false,
      agentCursor: 0,
      claudeSelected,
      agentFilterText: '',
      agentFilterActive: false,
    },
  };
}

export function enterUninstallScope(
  state: Extract<TuiState, { kind: 'uninstall-scope' }>,
  ctx: TuiContext,
): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const choices = uninstallChoices(ctx, scope);
  const validResume = (state.resumeSkills ?? []).filter((name) => choices.some((c) => c.skill.name === name));
  const selected =
    validResume.length > 0 ? validResume : choices.length > 0 ? [choices[0]!.skill.name] : [];
  return {
    state: {
      kind: 'uninstall-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
    },
  };
}

export function enterUpdateScope(state: Extract<TuiState, { kind: 'update-scope' }>, ctx: TuiContext): TuiTransition {
  const scope: Scope = state.cursor === 1 ? 'global' : 'project';
  const choices = updateChoices(ctx, scope);
  if (choices.length === 0) {
    const scopeText = scope === 'project' ? 'project' : 'global';
    return {
      state: noticeState('Update skills', [
        `All installed skills in ${scopeText} scope match the built-in snapshot.`,
        '',
        'To get newer content, run: sk update --self',
      ]),
    };
  }
  const validResume = (state.resumeSkills ?? []).filter((name) => choices.some((c) => c.skill.name === name));
  const selected =
    validResume.length > 0 ? validResume : choices.map((choice) => choice.skill.name);
  return {
    state: {
      kind: 'update-skills',
      scope,
      cursor: 0,
      selected,
      filterText: '',
      filterActive: false,
    },
  };
}
