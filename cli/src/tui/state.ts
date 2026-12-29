/**
 * Pure TUI state machine facade. Submodules live under `./state/`.
 */

export type { AgentId, ListRow, LocationKind } from '../types.js';
export {
  LOCATION_LABELS,
  MAIN_MENU_ACTIONS,
  MAIN_MENU_DIGITS,
  SCOPE_LABELS,
} from './state/types.js';
export type {
  ConflictChoice,
  InstallPreviewState,
  ListState,
  MainMenuAction,
  ProgressEntry,
  TuiContext,
  TuiIntent,
  TuiState,
  TuiTransition,
  UninstallPreviewState,
} from './state/types.js';
export {
  buildProgressEntries,
  defaultInstallSelection,
  diffSummaryText,
  envForScope,
  initialTuiState,
  invalidReasonText,
  isAgentChecked,
  isAgentLocked,
  isSkillCompatible,
  locationAgent,
  locationImpact,
  otherScope,
  platformTag,
  selectedAgentIds,
  visibleAgents,
} from './state/helpers.js';
export {
  buildListEntries,
  filterEntries,
  filterUninstallChoices,
  groupedListRows,
  groupedSkillRows,
  uninstallChoices,
  uninstallLocationKinds,
  updateChoices,
  visibleInstallSkillRows,
  visibleListEntries,
  visibleListRows,
  visibleUninstallChoices,
  visibleUpdateChoices,
} from './state/pickers.js';
export type {
  ListEntry,
  ListPickerRow,
  SkillPickerRow,
  UninstallChoice,
  UpdateChoice,
} from './state/pickers.js';
export {
  applyConflictChoice,
  conflictOptionsFor,
  installPreviewFor,
  markSkipped,
  nextConflictIndex,
  uninstallConflictOptions,
  uninstallPreviewFor,
  updatePreviewFor,
} from './state/plans.js';
export { reduceTui } from './state/reducers/index.js';
