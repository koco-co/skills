import { EXIT } from '../../../errors.js';
import type { KeyEvent } from '../../keys.js';
import { exitIntent } from '../helpers.js';
import type { TuiContext, TuiState, TuiTransition } from '../types.js';
import { reduceInfoFlow } from './info.js';
import { reduceInstallFlow } from './install.js';
import { reduceUninstallFlow } from './uninstall.js';
import { reduceUpdateFlow } from './update.js';

export function reduceTui(state: TuiState, key: KeyEvent, ctx: TuiContext): TuiTransition {
  if (key.name === 'ctrl-c') {
    if (state.kind === 'progress') return { state, intent: { type: 'abort' } };
    return exitIntent(EXIT.INTERRUPTED);
  }

  switch (state.kind) {
    case 'main':
    case 'list':
    case 'help':
    case 'version':
    case 'progress':
    case 'result':
    case 'notice':
      return reduceInfoFlow(state, key, ctx);
    case 'install-scope':
    case 'install-skills':
    case 'install-agents':
    case 'install-preview':
    case 'install-conflict':
      return reduceInstallFlow(state, key, ctx);
    case 'uninstall-scope':
    case 'uninstall-skills':
    case 'uninstall-locations':
    case 'uninstall-preview':
    case 'uninstall-conflict':
    case 'uninstall-extra':
      return reduceUninstallFlow(state, key, ctx);
    case 'update-scope':
    case 'update-skills':
    case 'update-preview':
      return reduceUpdateFlow(state, key, ctx);
  }
}
