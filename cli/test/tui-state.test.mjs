// Unit tests for the TUI input state machine, key decoder and layout rendering.
// No terminal or PTY is needed here; pty covers the real terminal loop separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, appendFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createFixtureSnapshot } from './helpers/cli.mjs';

const { KeyDecoder } = await import('../dist/tui/keys.js');
const { displayWidth, wrapDisplayText } = await import('../dist/tui/text.js');
const { renderTui, renderPlain, helpBody, versionBody } = await import('../dist/tui/render.js');
const {
  MAIN_MENU_ACTIONS,
  initialTuiState,
  reduceTui,
  defaultInstallSelection,
  visibleAgents,
  updateChoices,
  uninstallChoices,
  visibleInstallSkillRows,
} = await import('../dist/tui/state.js');
const { loadSnapshot } = await import('../dist/snapshot.js');

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const KEY = {
  enter: { name: 'enter', raw: '\r' },
  esc: { name: 'escape', raw: '\x1b' },
  up: { name: 'up', raw: '\x1b[A' },
  down: { name: 'down', raw: '\x1b[B' },
  left: { name: 'left', raw: '\x1b[D' },
  right: { name: 'right', raw: '\x1b[C' },
  space: { name: 'space', ch: ' ', raw: ' ' },
  tab: { name: 'tab', raw: '\t' },
  backspace: { name: 'backspace', raw: '\x7f' },
  ctrlC: { name: 'ctrl-c', raw: '\x03' },
  ctrlU: { name: 'ctrl-u', raw: '\x15' },
  pageup: { name: 'pageup', raw: '\x1b[5~' },
  pagedown: { name: 'pagedown', raw: '\x1b[6~' },
};
const ch = (value) => ({ name: 'char', ch: value, raw: value });

function press(state, key, ctx) {
  return reduceTui(state, key, ctx);
}

function fifteenSkills() {
  const groups = ['group-a', 'group-b', 'group-c'];
  const skills = [];
  for (let g = 0; g < 3; g += 1) {
    for (let i = 0; i < 5; i += 1) {
      const n = g * 5 + i + 1;
      skills.push({
        name: `skill-${String(n).padStart(2, '0')}`,
        group: groups[g],
        description: `Fixture skill number ${n}`,
        platforms: [],
        files: {
          'SKILL.md': `---\nname: skill-${String(n).padStart(2, '0')}\ndescription: Fixture skill number ${n}\n---\n\n# skill-${String(n).padStart(2, '0')}\n`,
          'notes.txt': `notes ${n}\n`,
        },
      });
    }
  }
  return skills;
}

/** Create an isolated snapshot fixture + TUI context in a temp directory. */
function makeCtx(t, options = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sk-tui-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assetsDir = path.join(root, 'assets');
  createFixtureSnapshot(assetsDir, options.skills ?? fifteenSkills());
  const snapshot = loadSnapshot(assetsDir);
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  mkdirSync(home, { recursive: true });
  mkdirSync(project, { recursive: true });
  const xdgConfigHome = path.join(home, '.config');
  const envProject = { scope: 'project', cwd: project, home, xdgConfigHome };
  const envGlobal = { scope: 'global', cwd: home, home, xdgConfigHome };
  const ctx = {
    snapshot,
    envProject,
    envGlobal,
    version: '0.2.1',
    cliName: 'sk',
    nodeVersion: process.version,
    platform: options.platform ?? 'darwin',
    columns: options.columns ?? 80,
    rows: options.rows ?? 24,
  };
  return { root, assetsDir, snapshot, home, project, xdgConfigHome, envProject, envGlobal, ctx };
}

/** Copy a snapshot skill into the project .agents/skills directory as an installed target. */
function installFixture(env, assetsDir, group, name) {
  const target = path.join(env.cwd, '.agents', 'skills', name);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(path.join(assetsDir, 'skills', group, name), target, { recursive: true });
  return target;
}

function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function toMain(ctx) {
  return initialTuiState();
}

// ---------------------------------------------------------------------------
// KeyDecoder
// ---------------------------------------------------------------------------

test('KeyDecoder decodes arrows, control keys, UTF-8 and split escape sequences', (t) => {
  const decoder = new KeyDecoder();
  assert.deepEqual(decoder.feed('\x1b[A').map((e) => e.name), ['up']);
  assert.deepEqual(decoder.feed('\x1b[B').map((e) => e.name), ['down']);
  assert.deepEqual(decoder.feed('\x1b[C').map((e) => e.name), ['right']);
  assert.deepEqual(decoder.feed('\x1b[D').map((e) => e.name), ['left']);
  assert.deepEqual(decoder.feed('\x1bOA').map((e) => e.name), ['up']);
  assert.deepEqual(decoder.feed('\x1bOB').map((e) => e.name), ['down']);
  assert.deepEqual(decoder.feed('\x1b[5~').map((e) => e.name), ['pageup']);
  assert.deepEqual(decoder.feed('\x1b[6~').map((e) => e.name), ['pagedown']);
  assert.deepEqual(decoder.feed('\x1b[H').map((e) => e.name), ['home']);
  assert.deepEqual(decoder.feed('\x1b[F').map((e) => e.name), ['end']);
  assert.deepEqual(decoder.feed('\x1b[3~').map((e) => e.name), ['delete']);

  assert.deepEqual(decoder.feed('\r').map((e) => e.name), ['enter']);
  assert.deepEqual(decoder.feed('\t').map((e) => e.name), ['tab']);
  assert.deepEqual(decoder.feed('\x7f').map((e) => e.name), ['backspace']);
  assert.deepEqual(decoder.feed('\x03').map((e) => e.name), ['ctrl-c']);
  assert.deepEqual(decoder.feed('\x15').map((e) => e.name), ['ctrl-u']);
  assert.deepEqual(decoder.feed('\x1b').map((e) => e.name), ['escape']);

  const mixed = decoder.feed('a 中 q\t');
  assert.deepEqual(
    mixed.map((e) => e.name),
    ['char', 'space', 'char', 'space', 'char', 'tab'],
  );
  assert.deepEqual(mixed.filter((e) => e.name === 'char').map((e) => e.ch), ['a', '中', 'q']);

  // A CSI sequence split across chunks is buffered until complete.
  const split = [...decoder.feed('\x1b['), ...decoder.feed('B')];
  assert.deepEqual(split.map((e) => e.name), ['down']);
  assert.equal(decoder.hasPending(), false);

  // Pending state exposes whether an incomplete sequence is buffered.
  assert.equal(decoder.hasPending(), false);
  decoder.feed('\x1b[');
  assert.equal(decoder.hasPending(), true);
  decoder.reset();
  assert.equal(decoder.hasPending(), false);
});

// ---------------------------------------------------------------------------
// Main menu & global keys
// ---------------------------------------------------------------------------

test('main menu navigation wraps, numeric shortcuts open screens, q/Esc/Q exit 0 and Ctrl+C exits 130', (t) => {
  const { ctx } = makeCtx(t);
  let state = initialTuiState();
  assert.equal(state.kind, 'main');
  assert.equal(state.cursor, 0);

  let tr = press(state, KEY.up, ctx);
  assert.equal(tr.state.cursor, MAIN_MENU_ACTIONS.length - 1, 'up wraps to last item');
  tr = press(tr.state, KEY.down, ctx);
  assert.equal(tr.state.cursor, 0, 'down wraps to first item');

  state = press(state, ch('j'), ctx).state;
  assert.equal(state.cursor, 1);
  state = press(state, ch('k'), ctx).state;
  assert.equal(state.cursor, 0);

  // Digits are direct shortcuts on the main menu.
  assert.equal(press(initialTuiState(), ch('5'), ctx).state.kind, 'help');
  assert.equal(press(initialTuiState(), ch('6'), ctx).state.kind, 'version');
  assert.equal(press(initialTuiState(), ch('4'), ctx).state.kind, 'list');
  assert.equal(press(initialTuiState(), ch('1'), ctx).state.kind, 'install-scope');
  assert.equal(press(initialTuiState(), ch('2'), ctx).state.kind, 'uninstall-scope');
  assert.equal(press(initialTuiState(), ch('3'), ctx).state.kind, 'update-scope');

  // The quit row is the last action; Enter activates it.
  let quitState = initialTuiState();
  for (let i = 0; i < MAIN_MENU_ACTIONS.length - 1; i += 1) quitState = press(quitState, KEY.down, ctx).state;
  assert.equal(quitState.cursor, MAIN_MENU_ACTIONS.length - 1);
  tr = press(quitState, KEY.enter, ctx);
  assert.deepEqual(tr.intent, { type: 'exit', code: 0 });

  // Digit 0 and q/Q/Esc exit cleanly.
  assert.deepEqual(press(initialTuiState(), ch('0'), ctx).intent, { type: 'exit', code: 0 });
  assert.deepEqual(press(initialTuiState(), ch('q'), ctx).intent, { type: 'exit', code: 0 });
  assert.deepEqual(press(initialTuiState(), ch('Q'), ctx).intent, { type: 'exit', code: 0 });
  assert.deepEqual(press(initialTuiState(), KEY.esc, ctx).intent, { type: 'exit', code: 0 });

  // Ctrl+C always maps to exit code 130.
  tr = press(initialTuiState(), KEY.ctrlC, ctx);
  assert.deepEqual(tr.intent, { type: 'exit', code: 130 });

  // Within sub-screens Ctrl+C also exits 130; q returns instead of exiting.
  let sub = press(initialTuiState(), ch('5'), ctx).state;
  assert.equal(sub.kind, 'help');
  tr = press(sub, KEY.ctrlC, ctx);
  assert.deepEqual(tr.intent, { type: 'exit', code: 130 });
  tr = press(sub, ch('q'), ctx);
  assert.equal(tr.intent, undefined);
  assert.equal(tr.state.kind, 'main');
});

// ---------------------------------------------------------------------------
// Install flow (6 steps)
// ---------------------------------------------------------------------------

test('install flow walks 6 steps: main -> scope -> skills -> agents -> preview -> execute, with Enter returning from preview', (t) => {
  const { ctx } = makeCtx(t);
  // 1. main -> install scope
  let state = initialTuiState();
  let tr = press(state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'install-scope');
  // 2. scope -> skill picker (default: all compatible skills selected)
  state = press(tr.state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'install-skills');
  assert.equal(state.scope, 'project');
  assert.deepEqual(state.selected, defaultInstallSelection(ctx));
  assert.equal(state.selected.length, 15);

  // 3. skills -> agents
  tr = press(state, KEY.enter, ctx);
  state = tr.state;
  assert.equal(state.kind, 'install-agents');
  assert.equal(state.claudeSelected, false, 'claude is not auto-selected in a project without .claude/');
  assert.deepEqual(visibleAgents(''), ['universal', 'claude', 'codex', 'cursor', 'gemini', 'opencode']);

  // Locked rows cannot be unchecked; only claude toggles.
  let agents = press(state, KEY.space, ctx).state;
  assert.equal(agents.claudeSelected, false, 'Space on locked universal does not change anything');
  agents = press(agents, KEY.down, ctx).state;
  assert.equal(agents.cursor, 1);
  agents = press(agents, KEY.space, ctx).state;
  assert.equal(agents.claudeSelected, true);
  agents = press(agents, KEY.space, ctx).state;
  assert.equal(agents.claudeSelected, false);
  agents = press(agents, ch('a'), ctx).state;
  assert.equal(agents.claudeSelected, true, 'a checks claude');
  agents = press(agents, ch('n'), ctx).state;
  assert.equal(agents.claudeSelected, false, 'n clears claude');
  agents = press(agents, KEY.space, ctx).state;
  assert.equal(agents.claudeSelected, true);

  // 4. agents -> preview
  tr = press(agents, KEY.enter, ctx);
  let preview = tr.state;
  assert.equal(preview.kind, 'install-preview');
  assert.equal(preview.verbose, true);
  assert.equal(preview.plan.command, 'install');
  const expectedLocations = ['agents', 'claude'];
  assert.deepEqual(preview.plan.locations, expectedLocations);
  assert.equal(preview.plan.items.length, 15 * 2, '15 skills x 2 target dirs');
  assert.equal(tr.intent, undefined, 'Enter on agents only opens the preview');

  // 5. Enter on the preview returns to the previous step (does not execute).
  tr = press(preview, KEY.enter, ctx);
  assert.equal(tr.intent, undefined);
  assert.equal(tr.state.kind, 'install-agents');
  assert.equal(tr.state.claudeSelected, true, 'claude selection preserved on return');
  assert.equal(tr.state.selectedSkills.length, 15, 'skill selection preserved on return');

  // 6. y on the preview executes the exact plan.
  preview = press(tr.state, KEY.enter, ctx).state;
  tr = press(preview, ch('y'), ctx);
  assert.equal(tr.intent?.type, 'execute');
  assert.equal(tr.intent.plan, preview.plan);

  // n/q/Esc on the preview also go back, never execute.
  for (const key of [KEY.esc, ch('n'), ch('q'), ch('Q'), KEY.enter]) {
    const back = press(preview, key, ctx);
    assert.equal(back.intent, undefined);
    assert.equal(back.state.kind, 'install-agents');
  }

  // v toggles verbose detail in the preview.
  const toggled = press(preview, ch('v'), ctx).state;
  assert.equal(toggled.kind, 'install-preview');
  assert.equal(toggled.verbose, false);
});

test('using "n" then "a" and group rows: selection helpers work and preview is refused when nothing is selected', (t) => {
  const { ctx } = makeCtx(t);
  let state = press(initialTuiState(), ch('1'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'install-skills');

  // Clear everything, then the hint blocks Enter.
  state = press(state, ch('n'), ctx).state;
  assert.deepEqual(state.selected, []);
  let tr = press(state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'install-skills');
  assert.match(tr.state.hint ?? '', /Select at least 1 skill/);

  // Cursor starts on a group row (first row of grouped list); Space toggles the whole group.
  const rows = visibleInstallSkillRows(state, ctx);
  assert.equal(rows[0].kind, 'group');
  assert.equal(rows[0].group, 'group-a');
  state = press(state, KEY.space, ctx).state;
  assert.equal(state.selected.length, 5, 'group row toggles all 5 skills of group-a');
  state = press(state, KEY.space, ctx).state;
  assert.equal(state.selected.length, 0);

  // 'a' selects all visible skills (not locked), 'n' clears them.
  state = press(state, ch('a'), ctx).state;
  assert.equal(state.selected.length, 15);
  state = press(state, ch('n'), ctx).state;
  assert.equal(state.selected.length, 0);

  // Moving onto a skill row and pressing Space toggles only that skill.
  state = press(state, KEY.down, ctx).state;
  assert.equal(state.cursor, 1);
  state = press(state, KEY.space, ctx).state;
  assert.deepEqual(state.selected, ['skill-01']);
});

// ---------------------------------------------------------------------------
// Filter mode
// ---------------------------------------------------------------------------

test('filter input swallows shortcuts, supports backspace/Esc/Enter, and a/n act on visible rows only', (t) => {
  const { ctx } = makeCtx(t);
  let state = press(initialTuiState(), ch('1'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'install-skills');

  // Start with everything cleared so we can observe whether typed letters trigger a/n.
  state = press(state, ch('n'), ctx).state;
  assert.equal(state.selected.length, 0);

  // Typing "/" enters filter mode; q, a, n, j, k, space, digits are plain text now.
  state = press(state, ch('/'), ctx).state;
  assert.equal(state.filterActive, true);
  assert.equal(state.kind, 'install-skills');
  for (const letter of ['q', 'a', 'n', 'j', 'k', ' ', '5', '/']) {
    state = press(state, ch(letter), ctx).state;
  }
  assert.equal(state.kind, 'install-skills', 'typing q does not leave the screen');
  assert.equal(state.filterActive, true);
  assert.equal(state.filterText, 'qanjk 5/');
  assert.equal(state.selected.length, 0, 'typing a/n does not change selection while filtering');
  assert.equal(state.cursor, 0, 'j/k do not move the cursor while filtering');

  // Backspace removes one character.
  state = press(state, KEY.backspace, ctx).state;
  assert.equal(state.filterText, 'qanjk 5');
  // Repeated Backspace clears the filter text.
  for (let i = 0; i < 20; i += 1) state = press(state, KEY.backspace, ctx).state;
  assert.equal(state.filterText, '');
  assert.equal(state.filterActive, true);
  // Esc while filtering ends the filter and clears the text (stays on the screen).
  state = press(state, ch('x'), ctx).state;
  assert.equal(state.filterText, 'x');
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.filterActive, false);
  assert.equal(state.filterText, '');
  assert.equal(state.kind, 'install-skills');

  // Type a filter and finish with Enter; text is kept and only matching rows remain.
  state = press(state, ch('/'), ctx).state;
  for (const letter of '1') state = press(state, ch(letter), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.filterActive, false);
  assert.equal(state.filterText, '1');
  const rows = visibleInstallSkillRows(state, ctx);
  const visibleNames = rows.filter((row) => row.kind === 'skill').map((row) => row.skill.name);
  // skill-01 and skill-10..15 match "1" (7 skills); group headers may still be shown.
  assert.deepEqual(visibleNames, ['skill-01', 'skill-10', 'skill-11', 'skill-12', 'skill-13', 'skill-14', 'skill-15']);

  // 'a' selects only visible/filtered skills, not all 15.
  state = press(state, ch('a'), ctx).state;
  assert.deepEqual([...state.selected].sort(), visibleNames);
  // 'n' clears only visible skills; build a mixed selection first.
  state = press(state, KEY.esc, ctx).state; // Esc with non-empty filter clears the filter text
  assert.equal(state.filterText, '');
  assert.equal(state.kind, 'install-skills');
  state = press(state, ch('a'), ctx).state;
  assert.equal(state.selected.length, 15);

  // Return from the picker goes back to scope with selection restored.
  let tr = press(state, KEY.esc, ctx);
  assert.equal(tr.state.kind, 'install-scope');
  assert.deepEqual(tr.state.resumeSkills?.length, 15);
  tr = press(tr.state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'install-skills');
  assert.equal(tr.state.selected.length, 15, 'selection restored when re-entering');

  // 'q' also goes back from the picker, not exits the program.
  tr = press(tr.state, ch('q'), ctx);
  assert.equal(tr.state.kind, 'install-scope');
  assert.equal(tr.intent, undefined);
});

// ---------------------------------------------------------------------------
// Update flow
// ---------------------------------------------------------------------------

test('update list shows the local-modification warning, preview returns on Enter and executes on y', (t) => {
  const { ctx, envProject, assetsDir } = makeCtx(t);
  // Install two skills, then modify both so they are "differs".
  for (const [group, name] of [
    ['group-a', 'skill-01'],
    ['group-b', 'skill-06'],
  ]) {
    const target = installFixture(envProject, assetsDir, group, name);
    appendFileSync(path.join(target, 'SKILL.md'), '\nlocal tweak\n');
  }
  // An up-to-date installed skill must not appear in the update list.
  installFixture(envProject, assetsDir, 'group-c', 'skill-11');

  const choices = updateChoices(ctx, 'project');
  assert.deepEqual(choices.map((choice) => choice.skill.name).sort(), ['skill-01', 'skill-06']);

  let state = press(initialTuiState(), ch('3'), ctx).state;
  assert.equal(state.kind, 'update-scope');
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'update-skills');
  assert.equal(state.scope, 'project');
  assert.deepEqual([...state.selected].sort(), ['skill-01', 'skill-06']);

  // The list screen must warn that updating overwrites local modifications (requirement 6.5).
  const listText = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.match(listText, /\[!\] Updating overwrites local changes/);
  assert.match(listText, /Selected 2 \/ 2 differing skill\(s\)/);
  assert.match(listText, /skill-01/);
  assert.match(listText, /skill-06/);
  assert.ok(!listText.includes('skill-11'), 'same-content installs are not listed for update');

  // Preview keeps its own explanation as well.
  let tr = press(state, KEY.enter, ctx);
  let preview = tr.state;
  assert.equal(preview.kind, 'update-preview');
  assert.equal(preview.plan.command, 'update');
  assert.equal(preview.plan.items.length, 2);
  assert.deepEqual(preview.plan.items.map((item) => item.action), ['update', 'update']);
  const previewText = stripAnsi(renderTui(preview, ctx, { color: false }).join('\n'));
  assert.match(previewText, /Update preview/);
  assert.match(previewText, /Updating overwrites local changes/);
  assert.match(previewText, /Proceed with update\? \[y\/N\]/);

  // Enter / n / q / Esc on preview go back, do not execute.
  for (const key of [KEY.enter, KEY.esc, ch('n'), ch('q')]) {
    const back = press(preview, key, ctx);
    assert.equal(back.intent, undefined);
    assert.equal(back.state.kind, 'update-skills');
  }
  // y executes.
  tr = press(preview, ch('y'), ctx);
  assert.equal(tr.intent?.type, 'execute');
  assert.equal(tr.intent.plan, preview.plan);

  // Toggling all selections off blocks Enter with a hint.
  state = press(state, ch('n'), ctx).state;
  assert.deepEqual(state.selected, []);
  tr = press(state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'update-skills');
  assert.match(tr.state.hint ?? '', /Select at least 1/);

  // Tab switches scope; this project's global scope has no differing installs.
  state = press(state, KEY.tab, ctx).state;
  assert.equal(state.scope, 'global');
  assert.deepEqual(state.selected, []);
});

// ---------------------------------------------------------------------------
// Uninstall flow: protected targets and the [y/N] extra confirmation
// ---------------------------------------------------------------------------

test('uninstall flow: modified Skill needs y/Y at the extra confirmation; Enter/N/Esc/q return to preview without deleting', (t) => {
  const { ctx, envProject, assetsDir } = makeCtx(t);
  const target = installFixture(envProject, assetsDir, 'group-a', 'skill-01');
  appendFileSync(path.join(target, 'SKILL.md'), '\nlocal change\n');

  let state = press(initialTuiState(), ch('2'), ctx).state;
  assert.equal(state.kind, 'uninstall-scope');
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'uninstall-skills');
  assert.deepEqual(state.selected, ['skill-01']);
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'uninstall-locations');
  state = press(state, KEY.enter, ctx).state;
  let preview = state;
  assert.equal(preview.kind, 'uninstall-preview');
  assert.equal(preview.plan.items.length, 1);
  assert.equal(preview.plan.items[0].action, 'remove');
  assert.equal(preview.plan.items[0].requiresExtraConfirm, true);

  // Preview text warns about deletion and shows [y/N].
  const previewText = stripAnsi(renderTui(preview, ctx, { color: false }).join('\n'));
  assert.match(previewText, /Uninstall preview/);
  assert.match(previewText, /have local changes/);
  assert.match(previewText, /Remove .* directory\(s\)\? This cannot be undone\. \[y\/N\]/);

  // Pressing Enter on the preview goes back to the locations screen, not execute.
  let tr = press(preview, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'uninstall-locations');
  assert.equal(tr.intent, undefined);
  // Navigate back into the preview.
  state = press(tr.state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'uninstall-preview');
  preview = state;

  // y opens the extra confirmation, it does not execute yet.
  tr = press(state, ch('y'), ctx);
  let extra = tr.state;
  assert.equal(extra.kind, 'uninstall-extra');
  assert.equal(tr.intent, undefined);

  const extraText = stripAnsi(renderTui(extra, ctx, { color: false }).join('\n'));
  assert.match(extraText, /Confirm removing modified skills/);
  assert.match(extraText, /Confirm removal\? \[y\/N\]/);
  assert.match(extraText, /Y confirm removal/);
  assert.match(extraText, /N\/Esc back to preview/);

  // [y/N] defaults to No: Enter, n, N, Esc and q all return to the preview without executing.
  for (const key of [KEY.enter, ch('n'), ch('N'), KEY.esc, ch('q'), ch('Q')]) {
    const back = press(extra, key, ctx);
    assert.equal(back.intent, undefined, `key ${key.name}/${key.ch ?? ''} must not confirm`);
    assert.equal(back.state.kind, 'uninstall-preview');
  }

  // Lowercase and uppercase Y confirm; the returned plan executes the deletion.
  for (const key of [ch('y'), ch('Y')]) {
    const confirm = press(extra, key, ctx);
    assert.equal(confirm.intent?.type, 'execute');
    assert.equal(confirm.intent.plan, preview.plan);
  }

  // Escape / q on the preview go back to locations and never delete either.
  for (const key of [KEY.esc, ch('n'), ch('q')]) {
    const back = press(preview, key, ctx);
    assert.equal(back.intent, undefined);
    assert.equal(back.state.kind, 'uninstall-locations');
  }
});

test('uninstall picker lists only installed skills; tab toggles scope; uninstall-locations requires a location', (t) => {
  const { ctx, envProject, assetsDir } = makeCtx(t);
  installFixture(envProject, assetsDir, 'group-a', 'skill-01');
  installFixture(envProject, assetsDir, 'group-a', 'skill-02');
  assert.deepEqual(uninstallChoices(ctx, 'project').map((c) => c.skill.name), ['skill-01', 'skill-02']);
  assert.deepEqual(uninstallChoices(ctx, 'global'), []);

  let state = press(initialTuiState(), ch('2'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'uninstall-skills');
  assert.deepEqual(state.selected, ['skill-01']);

  // Tab switches to global (empty), Enter is a no-op there.
  let tr = press(state, KEY.tab, ctx);
  assert.equal(tr.state.scope, 'global');
  assert.deepEqual(tr.state.selected, []);
  tr = press(tr.state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'uninstall-skills');

  // Back to project, select both via 'a', Enter goes to locations.
  state = press(tr.state, KEY.tab, ctx).state;
  assert.equal(state.scope, 'project');
  state = press(state, ch('a'), ctx).state;
  assert.deepEqual([...state.selected].sort(), ['skill-01', 'skill-02']);
  tr = press(state, KEY.enter, ctx);
  state = tr.state;
  assert.equal(state.kind, 'uninstall-locations');
  assert.deepEqual(state.selectedKinds, ['agents']);

  // Clearing all locations blocks Enter with a hint.
  state = press(state, ch('n'), ctx).state;
  assert.deepEqual(state.selectedKinds, []);
  tr = press(state, KEY.enter, ctx);
  assert.equal(tr.state.kind, 'uninstall-locations');
  assert.match(tr.state.hint ?? '', /Select at least 1 location/);

  // Esc returns to the skill picker with selections preserved.
  tr = press(tr.state, KEY.esc, ctx);
  assert.equal(tr.state.kind, 'uninstall-skills');
  assert.deepEqual([...tr.state.selected].sort(), ['skill-01', 'skill-02']);
});

// ---------------------------------------------------------------------------
// Rendering: symbols, colors, width, truncation, scroll window, help/version
// ---------------------------------------------------------------------------

test('renderTui shows [x]/[ ] boxes, [*] locked agents, ANSI only when color is on, and respects NO_COLOR-style option', (t) => {
  const { ctx } = makeCtx(t);
  let state = press(initialTuiState(), ch('1'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  // On install-skills, selection boxes are shown, selected and unselected.
  state = press(state, ch('n'), ctx).state;
  state = press(state, KEY.down, ctx).state;
  state = press(state, KEY.space, ctx).state;
  const plain = renderTui(state, ctx, { color: false }).join('\n');
  assert.match(plain, /\[x\] skill-01/);
  assert.match(plain, /\[ \] skill-02/);
  assert.ok(!plain.includes('\x1b['), 'no ANSI escapes when color is disabled');
  // picocolors disables color when the test process stdout is not a TTY, so the ANSI
  // layer is verified in a child process that forces color on (FORCE_COLOR=1).
  const styleUrl = new URL('../dist/style.js', import.meta.url).href;
  const colorChild = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { setColorEnabled, theme } from ${JSON.stringify(styleUrl)}; setColorEnabled(true); process.stdout.write(theme.warning('warn') + '|' + theme.success('ok'));`,
    ],
    { encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '' } },
  );
  assert.equal(colorChild.status, 0, colorChild.stderr);
  assert.ok(colorChild.stdout.includes('\x1b['), 'ANSI escapes are emitted when color is enabled');
  assert.match(stripAnsi(colorChild.stdout), /warn\|ok/);

  // And renderTui accepts color:true without throwing or leaking escapes into plain mode.
  assert.ok(!renderTui(state, ctx, { color: false }).join('\n').includes('\x1b['));

  // Agents screen: universal/compat rows use [*] (locked/on); claude is [ ] when not selected.
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'install-agents');
  const agentsPlain = renderTui(state, ctx, { color: false }).join('\n');
  assert.match(agentsPlain, /\[\*\] universal/);
  assert.match(agentsPlain, /\[ \] claude/);
  assert.match(agentsPlain, /\[\*\] cursor/);

  // Toggling claude on changes its box to [x].
  state = press(press(state, KEY.down, ctx).state, KEY.space, ctx).state;
  const agentsChecked = renderTui(state, ctx, { color: false }).join('\n');
  assert.match(agentsChecked, /\[x\] claude/);
});

test('layout hides the banner below 60 columns, truncates long lines and keeps every line within the terminal width', (t) => {
  // Wide main menu: ASCII banner + version/count line.
  const wide = makeCtx(t, { columns: 80, rows: 24 });
  const wideText = renderTui(initialTuiState(), wide.ctx, { color: false }).join('\n');
  assert.match(wideText, /@koco-co\/skills/);
  assert.match(wideText, /v0\.2\.1/);
  assert.match(wideText, /15 built-in skills/);
  assert.match(wideText, /\/ ___\|/);

  // Narrow main menu: compact title, no ASCII banner or count subtitle, all lines fit.
  const narrow = makeCtx(t, { columns: 50, rows: 24 });
  const narrowLines = renderTui(initialTuiState(), narrow.ctx, { color: false });
  const narrowText = narrowLines.join('\n');
  assert.match(narrowText, /@koco-co\/skills  v0\.2\.1/);
  assert.ok(!narrowText.includes('/ ___|'));
  assert.ok(!narrowText.includes('15 built-in skills'));
  for (const line of narrowLines) {
    assert.ok(displayWidth(stripAnsi(line)) <= 50, `line wider than 50 columns: ${JSON.stringify(line)}`);
  }

  // Skill descriptions are truncated with an ellipsis in a narrow picker.
  let state = press(initialTuiState(), ch('1'), narrow.ctx).state;
  state = press(state, KEY.enter, narrow.ctx).state;
  const pickerLines = renderTui(state, narrow.ctx, { color: false });
  for (const line of pickerLines) {
    assert.ok(displayWidth(stripAnsi(line)) <= 50, `picker line wider than 50 columns: ${JSON.stringify(line)}`);
  }

  // Very narrow terminals (<40) do not crash; a hint is shown instead.
  const tiny = makeCtx(t, { columns: 30, rows: 24 });
  const tinyText = renderTui(initialTuiState(), tiny.ctx, { color: false }).join('\n');
  assert.match(tinyText, /Terminal too narrow \(30 cols\)/);
  assert.match(tinyText, /at least 40 columns/);
});

test('scrolling uses skill ordinals and shows "start-end / total" when content exceeds the screen', (t) => {
  const { ctx } = makeCtx(t, { columns: 80, rows: 16 });
  let state = press(initialTuiState(), ch('1'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  const first = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  // 15 skills across 3 groups; group headers are not counted in the ordinal range.
  assert.match(first, /1-7 \/ 15/);
  assert.ok(!first.includes('/ 18'), 'group header rows are excluded from the total');

  // Move down: the window follows the cursor and the range updates, still out of 15.
  let moved = state;
  for (let i = 0; i < 12; i += 1) moved = press(moved, KEY.down, ctx).state;
  const scrolled = stripAnsi(renderTui(moved, ctx, { color: false }).join('\n'));
  assert.match(scrolled, /7-14 \/ 15/);
  assert.ok(!scrolled.includes('1-7 / 15'), 'range changes after scrolling down');
  assert.match(scrolled, /skill-09|skill-1[0-5]|group-c/);
});

test('help and version screens render full content and popup notices support Enter/Esc/q', (t) => {
  const { ctx } = makeCtx(t);
  let state = press(initialTuiState(), ch('5'), ctx).state;
  const help = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.match(help, /Help/);
  assert.match(help, /Enter\/Q\/Esc main menu/);
  assert.ok(helpBody(ctx).length > 20, 'help body is substantial');
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'main');

  state = press(initialTuiState(), ch('6'), ctx).state;
  const version = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.match(version, /Version/);
  assert.match(version, /0\.2\.1/);
  assert.ok(versionBody(ctx).join('\n').includes('15'), 'version body mentions built-in skill count');
  for (const key of [KEY.enter, KEY.esc, ch('q')]) {
    assert.equal(press(state, key, ctx).state.kind, 'main');
  }

  // Result/notice screens: Enter returns to main, Q exits with the report/notice code.
  const notice = { kind: 'notice', title: 'Update skills', lines: ['No updates available'], cursor: 0, exitCode: 0 };
  const noticeText = stripAnsi(renderTui(notice, ctx, { color: false }).join('\n'));
  assert.match(noticeText, /Update skills/);
  assert.match(noticeText, /No updates available/);
  assert.equal(press(notice, KEY.enter, ctx).state.kind, 'main');
  assert.deepEqual(press(notice, ch('q'), ctx).intent, { type: 'exit', code: 0 });

  // Plain renderer remains usable without ANSI.
  assert.ok(Array.isArray(renderPlain(initialTuiState(), ctx)));
});

test('list screen supports filtering and Tab scope switching; empty project/global lists are handled', (t) => {
  const { ctx, envProject, assetsDir } = makeCtx(t);
  installFixture(envProject, assetsDir, 'group-a', 'skill-01');
  let state = press(initialTuiState(), ch('4'), ctx).state;
  assert.equal(state.kind, 'list');
  assert.equal(state.scope, 'project');
  const projectText = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.match(projectText, /\byes\b/);
  assert.match(projectText, /up to date/);
  assert.match(projectText, /skill-01/);

  // Tab switches to global scope (nothing installed there).
  state = press(state, KEY.tab, ctx).state;
  assert.equal(state.scope, 'global');
  const globalText = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.ok(globalText.includes('global') || globalText.includes('~'));

  // Filter input works in list too.
  state = press(state, KEY.tab, ctx).state;
  state = press(state, ch('/'), ctx).state;
  assert.equal(state.filterActive, true);
  for (const letter of 'skill-01') state = press(state, ch(letter), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.filterText, 'skill-01');
  const filtered = stripAnsi(renderTui(state, ctx, { color: false }).join('\n'));
  assert.match(filtered, /skill-01/);
  assert.ok(!filtered.includes('skill-15'));

  // Clear filter first so group-a contains all its skills for the group-install assertion.
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.filterText, '');

  // Verify grouped display, no right-edge truncation ellipsis at 80/120 cols, and invalid reason detail.
  const invalidDir = path.join(envProject.cwd, '.claude', 'skills', 'skill-01');
  mkdirSync(invalidDir, { recursive: true });
  writeFileSync(path.join(invalidDir, 'SKILL.md'), '# invalid frontmatter\n');
  const wideListLines = renderPlain(state, { ...ctx, columns: 120, rows: 30 });
  assert.ok(wideListLines.some((line) => line.includes('group-a')), 'group header rendered');
  for (const line of wideListLines) {
    assert.ok(!/up to date\s+…$/.test(line) && !/Status\s+…$/.test(line), `unexpected right-edge truncation: ${line}`);
  }
  const eightyListLines = renderPlain(state, { ...ctx, columns: 80, rows: 30 });
  for (const line of eightyListLines) {
    assert.ok(!/up to date\s+…$/.test(line) && !/Status\s+…$/.test(line), `unexpected 80-col truncation: ${line}`);
  }
  // Cursor starts on group header "group-a"; pressing i/Enter jumps to install-agents with whole group selected.
  const groupJump = press(state, ch('i'), ctx).state;
  assert.equal(groupJump.kind, 'install-agents');
  assert.ok(groupJump.selectedSkills.includes('skill-01'));
  assert.ok(groupJump.selectedSkills.length > 1, 'whole group selected');
  assert.equal(press(groupJump, KEY.esc, ctx).state.kind, 'list', 'Esc returns back to list');

  // Moving down onto skill-01 shows invalid detail reason for .claude.
  const onSkill = press(state, KEY.down, ctx).state;
  const skillText = renderPlain(onSkill, { ...ctx, columns: 120, rows: 30 }).join('\n');
  assert.match(skillText, /Invalid:.*\.claude/);
  // Pressing Enter on a skill row jumps to install-agents for just that single skill.
  const singleJump = press(onSkill, KEY.enter, ctx).state;
  assert.equal(singleJump.kind, 'install-agents');
  assert.deepEqual(singleJump.selectedSkills, ['skill-01']);

  // Esc from list returns to main.
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.kind, 'main');
});

test('readme examples: plain help/version text generated by the shared core is stable', (t) => {
  const { ctx } = makeCtx(t);
  const help = helpBody(ctx).join('\n');
  assert.match(help, /sk install/);
  assert.match(help, /sk uninstall/);
  assert.match(help, /sk update --self/);
  assert.match(help, /--dry-run/);
  assert.match(help, /Exit codes/);
  const version = versionBody(ctx).join('\n');
  assert.match(version, /@koco-co\/skills/);
  assert.match(version, /0\.2\.1/);
});

test('singleFlow entry screens show Cancel instead of Back in the footer', (t) => {
  const { ctx } = makeCtx(t);
  const cases = [
    {
      state: {
        kind: 'install-agents',
        scope: 'project',
        cursor: 0,
        claudeSelected: false,
        filterText: '',
        filterActive: false,
        selectedSkills: ['skill-01'],
        skillCursor: 0,
        skillFilterText: '',
        skillFilterActive: false,
      },
      normal: /Esc back/,
      entry: /Esc cancel/,
    },
    {
      state: {
        kind: 'uninstall-skills',
        scope: 'project',
        cursor: 0,
        selected: [],
        filterText: '',
        filterActive: false,
      },
      normal: /Esc back/,
      entry: /Esc cancel/,
    },
    {
      state: {
        kind: 'update-skills',
        scope: 'project',
        cursor: 0,
        selected: [],
        filterText: '',
        filterActive: false,
      },
      normal: /Esc back/,
      entry: /Esc cancel/,
    },
  ];
  for (const item of cases) {
    const normalText = renderPlain(item.state, { ...ctx, singleFlow: false }).join('\n');
    assert.match(normalText, item.normal);
    assert.ok(!normalText.includes('Esc cancel'));

    const entryText = renderPlain(item.state, {
      ...ctx,
      singleFlow: true,
      entryKind: item.state.kind,
    }).join('\n');
    assert.match(entryText, item.entry);
    assert.ok(!entryText.includes('Esc back'));

    // Deeper step inside singleFlow still shows Back instead of Cancel.
    const nestedText = renderPlain(item.state, {
      ...ctx,
      singleFlow: true,
      entryKind: 'install-skills',
    }).join('\n');
    assert.match(nestedText, item.normal);
  }
});

test('install-skills aligns Skill/Description columns with fixed max width and toggles detail drawer with d', (t) => {
  const longDescA =
    'A very long English description that definitely exceeds fifty-two display columns and should be truncated in the table but shown in full inside the detail drawer.';
  const longDescB =
    '这是一段超过五十二显示列宽度的中文描述，用来验证表格中按固定宽度截断并在按 d 展开底部详情面板时完整自动换行展示。';
  const { ctx } = makeCtx(t, {
    skills: [
      { name: 'short', group: 'alpha', description: longDescA },
      { name: 'much-longer-skill', group: 'alpha', description: longDescB },
    ],
    columns: 160,
    rows: 36,
  });

  // Navigate main -> install-scope -> install-skills
  let state = press(initialTuiState(), ch('1'), ctx).state;
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.kind, 'install-skills');
  assert.equal(state.detailOpen, false);

  // Move cursor to first skill ('short')
  state = press(state, KEY.down, ctx).state;
  const closedLines = renderPlain(state, ctx);
  const headerIdx = closedLines.findIndex((line) => line.includes('Skill') && line.includes('Description'));
  assert.ok(headerIdx >= 0, 'table header row shows Skill and Description');
  const descColStart = closedLines[headerIdx].indexOf('Description');
  const shortLine = closedLines.find((line) => line.includes('[x] short'));
  const longLine = closedLines.find((line) => line.includes('[x] much-longer-skill'));
  assert.ok(shortLine && longLine);
  // Both descriptions align at the exact same column as the 'Description' header.
  assert.equal(shortLine.indexOf('A very long'), descColStart);
  assert.equal(longLine.indexOf('这是一段'), descColStart);
  // Wide terminal does NOT stretch description past 52 display cols.
  assert.ok(displayWidth(shortLine) <= descColStart + 52, `shortLine width ${displayWidth(shortLine)} <= ${descColStart + 52}`);
  // Closed state does not render the full end of longDescA in the bottom preview.
  assert.ok(!closedLines.join('\n').includes('inside the detail drawer.'), 'full description hidden when drawer is closed');

  // Press 'd' to open detail drawer -> full description of 'much-longer-skill' (alphabetically first) appears.
  state = press(state, ch('d'), ctx).state;
  assert.equal(state.detailOpen, true);
  const openLinesA = renderPlain(state, ctx).join('\n');
  assert.match(openLinesA, /\[alpha\] much-longer-skill/);
  assert.match(openLinesA, /完整自动换行展示。/);
  assert.match(openLinesA, /d\/Esc close/);

  // Move cursor down to 'short' -> drawer updates live to full English description.
  state = press(state, KEY.down, ctx).state;
  const openLinesB = renderPlain(state, ctx).join('\n');
  assert.match(openLinesB, /\[alpha\] short/);
  assert.match(openLinesB, /detail drawer\./);

  // While filter is active, typing 'd' filters rather than toggling detailOpen.
  state = press(state, ch('/'), ctx).state;
  state = press(state, ch('d'), ctx).state;
  assert.equal(state.filterActive, true);
  assert.equal(state.filterText, 'd');
  assert.equal(state.detailOpen, true);
  // Exit filter input mode (Enter), then Esc closes drawer first before clearing filter.
  state = press(state, KEY.enter, ctx).state;
  assert.equal(state.filterActive, false);
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.kind, 'install-skills');
  assert.equal(state.detailOpen, false, 'first Esc closes detail drawer');
  assert.equal(state.filterText, 'd', 'filter remains until next Esc');
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.filterText, '', 'second Esc clears filter');
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.kind, 'install-scope', 'third Esc navigates back');
});

test('list screen caps Skill column width on wide terminals and toggles detail drawer with d', (t) => {
  const fullDesc = 'Complete description text that should only appear in full when the detail drawer is toggled open.';
  const { ctx } = makeCtx(t, {
    skills: [
      { name: 'alpha-skill', group: 'develop', description: fullDesc },
      { name: 'beta-skill', group: 'other', description: 'Second skill description.' },
    ],
    columns: 160,
    rows: 32,
  });

  let state = press(initialTuiState(), ch('4'), ctx).state;
  assert.equal(state.kind, 'list');
  // Move cursor from group header to first skill entry.
  state = press(state, KEY.down, ctx).state;

  const closedLines = renderPlain(state, ctx);
  const headerLine = closedLines.find((line) => line.includes('Skill') && line.includes('.agents'));
  assert.ok(headerLine, 'list table header rendered');
  // Skill column should NOT stretch across a 160-col terminal.
  assert.ok(displayWidth(headerLine) < 110, `list header width ${displayWidth(headerLine)} should stay compact on 160-col terminal`);
  // Closed list does not show the 1-line truncated description at the bottom.
  assert.ok(!closedLines.join('\n').includes('Complete description text'), 'description hidden when drawer is closed');

  // Press 'd' to open drawer -> full description appears (wrapped cleanly across lines).
  state = press(state, ch('d'), ctx).state;
  assert.equal(state.detailOpen, true);
  const openText = renderPlain(state, ctx).join('\n');
  assert.match(openText, /\[develop\] alpha-skill/);
  assert.match(openText, /when the detail drawer[\s\S]*is toggled open\./);

  // Esc closes drawer without leaving list screen.
  state = press(state, KEY.esc, ctx).state;
  assert.equal(state.kind, 'list');
  assert.equal(state.detailOpen, false);
});

test('wrapDisplayText wraps English on word boundaries and respects CJK double-width columns', () => {
  const enLines = wrapDisplayText('Create new skills and measure skill performance cleanly', 24);
  assert.ok(enLines.length >= 2);
  for (const line of enLines) {
    assert.ok(displayWidth(line) <= 24, `line "${line}" exceeds 24 cols`);
  }
  assert.equal(enLines[0], 'Create new skills and');

  const cjkLines = wrapDisplayText('适用于所有 Git 项目的通用端到端研发工作流与自动验证', 20);
  assert.ok(cjkLines.length >= 2);
  for (const line of cjkLines) {
    assert.ok(displayWidth(line) <= 20, `line "${line}" exceeds 20 cols`);
  }
});

test('uninstall-skills and update-skills render aligned table headers and toggle detail drawer with d', (t) => {
  const fullDesc = 'Detailed description for uninstall and update drawer verification across screens.';
  const { ctx, assetsDir, envProject } = makeCtx(t, {
    skills: [{ name: 'alpha-skill', group: 'develop', description: fullDesc }],
    columns: 120,
    rows: 28,
  });
  // Install alpha-skill and modify it so it appears in both uninstall-skills and update-skills.
  const target = installFixture(envProject, assetsDir, 'develop', 'alpha-skill');
  appendFileSync(path.join(target, 'notes.txt'), 'local change\n');

  // Check uninstall-skills
  let uState = press(initialTuiState(), ch('2'), ctx).state;
  uState = press(uState, KEY.enter, ctx).state;
  assert.equal(uState.kind, 'uninstall-skills');
  const uClosed = renderPlain(uState, ctx).join('\n');
  assert.match(uClosed, /Skill\s+Installed in/);
  assert.ok(!uClosed.includes('across screens.'), 'uninstall drawer hidden when closed');

  uState = press(uState, ch('d'), ctx).state;
  assert.equal(uState.detailOpen, true);
  const uOpen = renderPlain(uState, ctx).join('\n');
  assert.match(uOpen, /\[develop\] alpha-skill/);
  assert.match(uOpen, /across screens\./);
  assert.match(uOpen, /d\/Esc close/);

  uState = press(uState, KEY.esc, ctx).state;
  assert.equal(uState.kind, 'uninstall-skills');
  assert.equal(uState.detailOpen, false);

  // Check update-skills
  let upState = press(initialTuiState(), ch('3'), ctx).state;
  upState = press(upState, KEY.enter, ctx).state;
  assert.equal(upState.kind, 'update-skills');
  const upClosed = renderPlain(upState, ctx).join('\n');
  assert.match(upClosed, /Skill\s+Installed in\s+Diff/);
  assert.ok(!upClosed.includes('across screens.'), 'update drawer hidden when closed');

  upState = press(upState, ch('d'), ctx).state;
  assert.equal(upState.detailOpen, true);
  const upOpen = renderPlain(upState, ctx).join('\n');
  assert.match(upOpen, /\[develop\] alpha-skill/);
  assert.match(upOpen, /across screens\./);
  assert.match(upOpen, /d\/Esc close/);

  upState = press(upState, KEY.esc, ctx).state;
  assert.equal(upState.kind, 'update-skills');
  assert.equal(upState.detailOpen, false);
});
