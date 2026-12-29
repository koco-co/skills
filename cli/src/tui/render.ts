/**
 * Pure screen rendering facade for the TUI. Submodules live under `./render/`.
 */

import { theme } from '../style.js';
import { LOCATION_LABELS, type TuiContext, type TuiState } from './state.js';
import { truncateAnsi } from './text.js';
import {
  installAgentsScreen,
  installSkillsScreen,
  listScreen,
  scopeScreen,
  uninstallLocationsScreen,
  uninstallSkillsScreen,
  updateSkillsScreen,
} from './render/pickers.js';
import {
  conflictScreen,
  planPreviewScreen,
  uninstallExtraScreen,
} from './render/preview.js';
import {
  helpBody,
  helpScreen,
  mainScreen,
  noticeScreen,
  progressScreen,
  resultBody,
  resultScreen,
  versionBody,
  versionScreen,
} from './render/screens.js';

export { helpBody, resultBody, versionBody };

/**
 * Render the current state into framed lines (without cursor positioning or
 * line separators). Each line is guaranteed to fit within `ctx.columns`.
 */
export function renderTui(state: TuiState, ctx: TuiContext, options: { color?: boolean } = {}): string[] {
  const colorEnabled = options.color ?? false;
  // Very narrow terminals: keep the TUI session alive and explain how to recover,
  // instead of crashing or dumping a broken layout. 40..59 columns still render.
  if (ctx.columns < 40) {
    return [
      '',
      `  Terminal too narrow (${ctx.columns} cols)`,
      '  Resize to at least 40 columns to continue, or press q / Esc to quit.',
    ];
  }
  switch (state.kind) {
    case 'main':
      return mainScreen(state, ctx);
    case 'install-scope':
    case 'uninstall-scope':
    case 'update-scope':
      return scopeScreen(state, ctx, colorEnabled);
    case 'install-skills':
      return installSkillsScreen(state, ctx, colorEnabled);
    case 'install-agents':
      return installAgentsScreen(state, ctx, colorEnabled);
    case 'uninstall-skills':
      return uninstallSkillsScreen(state, ctx, colorEnabled);
    case 'uninstall-locations':
      return uninstallLocationsScreen(state, ctx, colorEnabled);
    case 'update-skills':
      return updateSkillsScreen(state, ctx, colorEnabled);
    case 'install-preview':
    case 'uninstall-preview':
    case 'update-preview':
      return planPreviewScreen(state, ctx, colorEnabled);
    case 'install-conflict':
    case 'uninstall-conflict':
      return conflictScreen(state, ctx, colorEnabled);
    case 'uninstall-extra':
      return uninstallExtraScreen(state, ctx, colorEnabled);
    case 'list':
      return listScreen(state, ctx);
    case 'help':
      return helpScreen(state, ctx);
    case 'version':
      return versionScreen(state, ctx);
    case 'progress':
      return progressScreen(state, ctx, colorEnabled);
    case 'result':
      return resultScreen(state, ctx, colorEnabled);
    case 'notice':
      return noticeScreen(state, ctx);
    default:
      return [];
  }
}

/** Convenience for tests: strip ANSI and trim trailing spaces from rendered lines. */
export function renderPlain(state: TuiState, ctx: TuiContext): string[] {
  return renderTui(state, ctx, { color: false }).map((line) => line.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\s+$/, ''));
}
