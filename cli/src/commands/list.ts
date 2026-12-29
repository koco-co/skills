import { ALL_LOCATION_KINDS } from '../agents.js';
import type { ParsedOptions } from '../args.js';
import { EXIT } from '../errors.js';
import { buildListJson, formatListText, installedRows } from '../output.js';
import { resolveSkillSelection } from '../plan.js';
import { scopeEnvFor, type Runtime } from '../runtime.js';
import { loadSnapshot } from '../snapshot.js';
import { buildListRows } from '../status.js';
import type { Scope, Snapshot } from '../types.js';
import { reportFailure, toAppError, type FailureContext } from './shared.js';

export async function runList(options: ParsedOptions, runtime: Runtime): Promise<number> {
  const scope: Scope = options.global ? 'global' : 'project';
  const context: FailureContext = {
    command: 'list',
    json: options.json,
    dryRun: false,
    scope,
  };
  let snapshot: Snapshot;
  try {
    snapshot = loadSnapshot(runtime.assetsDir);
  } catch (err) {
    return reportFailure(runtime, toAppError(err, 'E_SNAPSHOT'), context);
  }
  const env = scopeEnvFor(runtime, scope);
  let filteredSnapshot = snapshot;
  if (options.groups.length > 0) {
    try {
      const selected = resolveSkillSelection(snapshot, null, options.groups, 'list');
      const names = new Set(selected.map((skill) => skill.name));
      filteredSnapshot = {
        ...snapshot,
        skills: selected,
        getSkill: (name: string) => (names.has(name) ? snapshot.getSkill(name) : undefined),
      };
    } catch (err) {
      return reportFailure(runtime, toAppError(err), context);
    }
  }
  const rows = buildListRows(filteredSnapshot, env, ALL_LOCATION_KINDS);
  if (options.json) {
    const visible = options.installed ? installedRows(rows) : rows;
    runtime.stdout.write(`${JSON.stringify(buildListJson(visible, scope))}\n`);
    return EXIT.OK;
  }
  runtime.stdout.write(`${formatListText(filteredSnapshot, env, rows, options.installed)}\n`);
  return EXIT.OK;
}
