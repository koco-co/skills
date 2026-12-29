#!/usr/bin/env node
import process from 'node:process';
import { runCli } from './commands.js';
import { EXIT } from './errors.js';
import {
  cleanupActiveOperationsSync,
  markInterrupted,
  runTerminalRestore,
} from './interrupt.js';
import { createRuntime } from './runtime.js';

const runtime = createRuntime();
let signalHandled = false;

function handleSignal(signal: NodeJS.Signals): void {
  if (signalHandled) {
    process.exit(EXIT.INTERRUPTED);
  }
  signalHandled = true;
  markInterrupted(signal);
  try {
    runTerminalRestore();
  } catch {
    // Best effort: restore terminal attributes and leave the alternate screen.
  }
  try {
    cleanupActiveOperationsSync();
  } catch {
    // Best effort: remove temp dirs and roll back backups synchronously.
  }
  try {
    process.stderr.write(`\nInterrupted (${signal}), cleaned up temporary files and restored state.\n`);
  } catch {
    // Ignore stderr write failures (closed pipe).
  }
  process.exit(EXIT.INTERRUPTED);
}

process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

async function main(): Promise<void> {
  try {
    const code = await runCli(process.argv.slice(2), runtime);
    process.exitCode = code;
  } catch (err) {
    try {
      runTerminalRestore();
    } catch {
      // ignore
    }
    try {
      cleanupActiveOperationsSync();
    } catch {
      // ignore
    }
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    if (runtime.debug && err instanceof Error && err.stack) {
      process.stderr.write(`${err.stack}\n`);
    }
    process.exitCode = EXIT.RUNTIME;
  }
}

void main();
