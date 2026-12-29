/**
 * Interactive TUI application: wires the pure state machine to raw terminal
 * input, renders frames into the alternate screen and executes plans through
 * the shared core (buildPlan -> executePlan).
 */

import process from 'node:process';
import { EXIT, errorInfoFromUnknown } from '../errors.js';
import { executePlan } from '../executor.js';
import { InterruptedError, isInterrupted, markInterrupted } from '../interrupt.js';
import { loadSnapshot } from '../snapshot.js';
import { isColorEnabled } from '../style.js';
import type { ExecutionReport } from '../executor.js';
import type { Plan, Snapshot } from '../types.js';
import { scopeEnvFor, type Runtime } from '../runtime.js';
import { CLI_VERSION } from '../version.js';
import { renderTui } from './render.js';
import {
  buildProgressEntries,
  initialTuiState,
  reduceTui,
  type ProgressEntry,
  type TuiContext,
  type TuiState,
} from './state.js';
import { NodeTerminal } from './terminal.js';

function isInterruptedError(err: unknown): boolean {
  if (err instanceof InterruptedError) return true;
  if (err instanceof Error && err.name === 'InterruptedError') return true;
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'E_INTERRUPTED';
}

function writeStderrLine(runtime: Runtime, text: string): void {
  try {
    runtime.stderr.write(`${text}\n`);
  } catch {
    // ignore closed stderr
  }
}

export interface TuiRunOptions {
  /** Override the initial screen (used by `sk install|uninstall|update` in TTY). */
  initialState?: TuiState;
  /** Exit immediately after completing or backing out of the initial flow instead of entering the main menu. */
  singleFlow?: boolean;
  /** Preloaded snapshot to avoid reading disk twice. */
  snapshot?: Snapshot;
  /** Whether `--force` was passed to the CLI command launching this TUI. */
  force?: boolean;
}

const FLOW_RANKS: Readonly<Partial<Record<TuiState['kind'], number>>> = {
  main: -1,
  'install-scope': 0,
  'install-skills': 1,
  'install-agents': 2,
  'install-preview': 3,
  'install-conflict': 4,
  'uninstall-scope': 0,
  'uninstall-skills': 1,
  'uninstall-locations': 2,
  'uninstall-preview': 3,
  'uninstall-conflict': 4,
  'uninstall-extra': 5,
  'update-scope': 0,
  'update-skills': 1,
  'update-preview': 2,
  progress: 99,
  result: 99,
  notice: 99,
};

function flowRankOf(kind: TuiState['kind']): number {
  return FLOW_RANKS[kind] ?? -1;
}

/**
 * Run the interactive TUI. Resolves with the process exit code once the user
 * exits, the terminal is restored, or an execution is interrupted.
 */
export async function runTui(runtime: Runtime, options: TuiRunOptions = {}): Promise<number> {
  let snapshot: Snapshot;
  if (options.snapshot) {
    snapshot = options.snapshot;
  } else {
    try {
      snapshot = loadSnapshot(runtime.assetsDir);
    } catch (err) {
      const info = errorInfoFromUnknown(err, { code: 'E_SNAPSHOT', debug: runtime.debug });
      writeStderrLine(runtime, `[failed] ${info.code}: ${info.message}`);
      return err instanceof Error && 'exitCode' in err ? ((err as { exitCode?: number }).exitCode ?? EXIT.RUNTIME) : EXIT.RUNTIME;
    }
  }

  if (!runtime.isTTY) {
    writeStderrLine(runtime, 'Interactive mode requires a TTY. Run `sk help` for usage.');
    return EXIT.USAGE;
  }

  const terminal = new NodeTerminal({ stdin: runtime.stdin, stdout: runtime.stdout });
  const ctx: TuiContext = {
    snapshot,
    envProject: scopeEnvFor(runtime, 'project'),
    envGlobal: scopeEnvFor(runtime, 'global'),
    version: CLI_VERSION,
    cliName: 'sk',
    nodeVersion: process.versions.node,
    platform: runtime.platform,
    columns: terminal.columns,
    rows: terminal.rows,
    singleFlow: options.singleFlow ?? false,
    force: options.force ?? false,
    debug: runtime.debug,
  };

  const singleFlow = options.singleFlow ?? false;
  let state: TuiState = options.initialState ?? initialTuiState();
  const entryRank = flowRankOf(state.kind);
  if (singleFlow) ctx.entryKind = state.kind;
  let finished = false;
  let executing = false;
  let pendingAbort = false;
  let currentAbort: AbortController | null = null;
  let resolveDone!: (code: number) => void;
  const done = new Promise<number>((resolve) => {
    resolveDone = resolve;
  });

  const draw = (): void => {
    if (finished) return;
    if (runningTerminal !== terminal) return;
    try {
      const lines = renderTui(state, ctx, { color: isColorEnabled() });
      terminal.draw(lines);
    } catch {
      // Rendering must never crash the session; the next key or resize redraws.
    }
  };
  const runningTerminal = terminal;

  const finish = (code: number): void => {
    if (finished) return;
    finished = true;
    executing = false;
    currentAbort = null;
    try {
      terminal.restore();
    } catch {
      // ignore
    }
    resolveDone(code);
  };

  const runExecution = async (plan: Plan): Promise<void> => {
    executing = true;
    pendingAbort = false;
    const controller = new AbortController();
    currentAbort = controller;
    const entries = buildProgressEntries(plan);
    state = { kind: 'progress', plan, entries };
    draw();

    const env = plan.scope === 'project' ? ctx.envProject : ctx.envGlobal;
    const findEntry = (item: Plan['items'][number]): ProgressEntry | undefined =>
      entries.find((entry) => entry.item === item);

    let report: ExecutionReport | null = null;
    let unexpected: unknown = null;
    try {
      report = await executePlan(plan, {
        snapshot: ctx.snapshot,
        env,
        dryRun: false,
        debug: runtime.debug,
        signal: controller.signal,
        onEvent: (event) => {
          const entry = findEntry(event.item);
          if (entry) {
            if (event.type === 'item-start') {
              entry.state = 'working';
              entry.copyText = undefined;
            } else if (event.type === 'copy') {
              entry.state = 'working';
              entry.copyText = `copying ${event.index}/${event.total}`;
            } else if (event.type === 'item-finish') {
              entry.result = event.result;
              entry.copyText = undefined;
              entry.state =
                event.result.action === 'failed'
                  ? 'failed'
                  : event.result.action === 'skipped' || event.result.action === 'conflict'
                    ? 'skipped'
                    : 'done';
            }
          }
          if (!finished && !pendingAbort) draw();
        },
      });
    } catch (err) {
      unexpected = err;
    }

    executing = false;
    currentAbort = null;

    if (pendingAbort || controller.signal.aborted || isInterrupted() || isInterruptedError(unexpected)) {
      finish(EXIT.INTERRUPTED);
      return;
    }
    if (unexpected || !report) {
      const info = errorInfoFromUnknown(unexpected, { code: 'E_INTERNAL', debug: runtime.debug });
      state = {
        kind: 'notice',
        title: 'Execution failed',
        lines: [`[failed] ${info.code}: ${info.message}`, '', 'Operation did not complete. Check permissions, disk space, or target directory and try again.'],
        cursor: 0,
        exitCode: EXIT.RUNTIME,
      };
      draw();
      return;
    }
    state = { kind: 'result', report, cursor: 0 };
    draw();
  };

  terminal.onResizeEvent((columns, rows) => {
    ctx.columns = columns;
    ctx.rows = rows;
    draw();
  });

  terminal.onEnd(() => {
    if (executing) {
      pendingAbort = true;
      markInterrupted('EOF');
      currentAbort?.abort();
    }
    finish(executing ? EXIT.INTERRUPTED : 0);
  });

  terminal.onKey((key) => {
    if (finished) return;
    if (executing) {
      if (key.name === 'ctrl-c') {
        pendingAbort = true;
        markInterrupted('SIGINT');
        currentAbort?.abort();
        draw();
      }
      return;
    }
    const prevState = state;
    const transition = reduceTui(state, key, ctx);
    state = transition.state;
    const intent = transition.intent;
    if (singleFlow) {
      if (prevState.kind === 'result' && (intent?.type === 'exit' || state.kind === 'main')) {
        finish(prevState.report.exitCode);
        return;
      }
      if (prevState.kind === 'notice' && (intent?.type === 'exit' || state.kind === 'main')) {
        finish(prevState.exitCode);
        return;
      }
      if (!intent && (state.kind === 'main' || flowRankOf(state.kind) < entryRank)) {
        finish(EXIT.INTERRUPTED);
        return;
      }
    }
    if (intent) {
      if (intent.type === 'exit') {
        finish(intent.code);
        return;
      }
      if (intent.type === 'execute') {
        void runExecution(intent.plan);
        return;
      }
      if (intent.type === 'abort') {
        pendingAbort = true;
        markInterrupted('SIGINT');
        currentAbort?.abort();
        return;
      }
    }
    draw();
  });

  terminal.enter();
  draw();
  return done;
}
