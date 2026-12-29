import process from 'node:process';
import type { CommandName } from '../args.js';
import { EXIT } from '../errors.js';
import { helpFor, rootHelp } from '../help.js';
import type { Runtime } from '../runtime.js';
import { loadSnapshot } from '../snapshot.js';
import type { JsonOutput, Snapshot } from '../types.js';
import { CLI_NAME, CLI_VERSION } from '../version.js';
import { toAppError } from './shared.js';

export interface SnapshotLookup {
  snapshot?: Snapshot;
  error?: string;
}

export function loadSnapshotSafe(runtime: Runtime): SnapshotLookup {
  try {
    return { snapshot: loadSnapshot(runtime.assetsDir) };
  } catch (err) {
    return { error: toAppError(err, 'E_SNAPSHOT').message };
  }
}

export interface VersionPayload {
  name: string;
  version: string;
  node: string;
  snapshot: { commit: string; generatedAt: string; skillCount: number } | null;
  snapshotError?: string;
}

export function versionPayload(runtime: Runtime, lookup?: SnapshotLookup): VersionPayload {
  const found = lookup ?? loadSnapshotSafe(runtime);
  const payload: VersionPayload = {
    name: CLI_NAME,
    version: CLI_VERSION,
    node: process.version,
    snapshot: found.snapshot
      ? {
          commit: found.snapshot.commit,
          generatedAt: found.snapshot.generatedAt,
          skillCount: found.snapshot.skills.length,
        }
      : null,
  };
  if (found.error !== undefined) payload.snapshotError = found.error;
  return payload;
}

export function formatVersionText(payload: VersionPayload): string {
  const lines: string[] = [`${payload.name} ${payload.version}`];
  if (payload.snapshot) {
    lines.push(`Snapshot: ${payload.snapshot.commit} (${payload.snapshot.generatedAt})`);
    lines.push(`Skills: ${payload.snapshot.skillCount}`);
  } else {
    lines.push(`Snapshot: unavailable (${payload.snapshotError ?? 'unknown error'})`);
  }
  lines.push(`Node: ${payload.node}`);
  return lines.join('\n');
}

export function versionText(runtime: Runtime, lookup?: SnapshotLookup): string {
  return formatVersionText(versionPayload(runtime, lookup));
}

export interface HelpPayload {
  topic: string | null;
  text: string;
}

export function helpPayload(topic: string | null): HelpPayload {
  return { topic, text: topic === null ? rootHelp() : helpFor(topic as CommandName) };
}

export function helpJson(payload: HelpPayload): JsonOutput {
  return {
    schemaVersion: 1,
    command: 'help',
    ok: true,
    dryRun: false,
    scope: 'project',
    results: [],
    errors: [],
    help: payload,
  };
}

export function versionJson(payload: VersionPayload): JsonOutput {
  return {
    schemaVersion: 1,
    command: 'version',
    ok: true,
    dryRun: false,
    scope: 'project',
    results: [],
    errors: [],
    version: payload,
  };
}

export function emitHelp(runtime: Runtime, payload: HelpPayload, json: boolean): number {
  if (json) runtime.stdout.write(`${JSON.stringify(helpJson(payload))}\n`);
  else runtime.stdout.write(`${payload.text}\n`);
  return EXIT.OK;
}

export function emitVersion(runtime: Runtime, payload: VersionPayload, json: boolean): number {
  if (json) runtime.stdout.write(`${JSON.stringify(versionJson(payload))}\n`);
  else runtime.stdout.write(`${formatVersionText(payload)}\n`);
  return EXIT.OK;
}
