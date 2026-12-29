// Regression tests for terminal frame rendering. These run everywhere (no PTY
// required) and emulate the visible screen so an erase-after-write bug cannot
// hide behind substring matches on the raw ANSI stream.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { renderScreen } from './helpers/ansi-screen.mjs';

const { NodeTerminal } = await import('../dist/tui/terminal.js');

function createRecordingTerminal(columns = 80, rows = 24) {
  const stdout = new EventEmitter();
  stdout.columns = columns;
  stdout.rows = rows;
  const chunks = [];
  stdout.write = (chunk) => {
    chunks.push(String(chunk));
    return true;
  };
  const stdin = new EventEmitter();
  stdin.isTTY = false;
  return { terminal: new NodeTerminal({ stdin, stdout }), chunks };
}

test('TUI draw leaves an initial frame visible on screen', () => {
  const { terminal, chunks } = createRecordingTerminal();
  terminal.draw(['AGENT SKILLS', '  > 1  安装 Skill', '  ↑↓/k/j 移动']);

  const screen = renderScreen(chunks.join(''), { cols: 80, rows: 24 });
  assert.match(screen, /AGENT SKILLS/);
  assert.match(screen, /安装 Skill/);
  assert.match(screen, /↑↓\/k\/j 移动/);
});

test('TUI redraw clears stale rows while keeping the new frame visible', () => {
  const { terminal, chunks } = createRecordingTerminal();
  terminal.draw(['first line', 'second line', 'third line']);
  const firstFrame = chunks.join('');
  chunks.length = 0;
  terminal.draw(['only line']);

  const screen = renderScreen(firstFrame + chunks.join(''), { cols: 80, rows: 24 });
  assert.match(screen, /only line/);
  assert.doesNotMatch(screen, /first line|second line|third line/);
});
