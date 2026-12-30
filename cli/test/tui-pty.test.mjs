// End-to-end TUI tests in a real POSIX pseudo-terminal.
// The TUI state machine and layout are unit-tested separately in tui-state.test.mjs;
// here we verify terminal raw mode, rendering, key delivery, execution and cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CLI_PATH,
  REPO_ROOT,
  createSandbox,
  runCli,
  sandboxEnv,
  tempDir,
} from './helpers/cli.mjs';
import { renderAltScreens } from './helpers/ansi-screen.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PTY_DRIVER = path.join(HERE, 'helpers', 'pty_driver.py');
const PTY_UNAVAILABLE =
  process.platform === 'win32' ? 'POSIX pseudo-terminal tests are skipped on Windows' : null;

const SNAPSHOT = JSON.parse(readFileSync(path.join(REPO_ROOT, 'cli', 'assets', 'snapshot.json'), 'utf8'));
const CLI_VERSION = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).version;
const IS_COMPATIBLE = (skill) =>
  skill.platforms.length === 0 || skill.platforms.includes(process.platform);
const COMPATIBLE_SKILLS = SNAPSHOT.skills.filter(IS_COMPATIBLE);
const EXPECTED_SELECTED = COMPATIBLE_SKILLS.length;
const TOTAL_SKILLS = SNAPSHOT.skills.length;

/** Build a clean PTY environment: temporary HOME, color enabled, no NO_COLOR inherited. */
function ptyEnv(sandbox, extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key === 'NO_COLOR' ||
      key === 'FORCE_COLOR' ||
      key === 'CLICOLOR' ||
      key === 'CLICOLOR_FORCE' ||
      key === 'SK_DEBUG' ||
      key === 'CI' ||
      key === 'npm_config_color' ||
      key.toLowerCase().startsWith('npm_config_') ||
      key === 'npm_command' ||
      key === 'npm_execpath'
    ) {
      delete env[key];
    }
  }
  Object.assign(env, {
    HOME: sandbox.home,
    USERPROFILE: sandbox.home,
    XDG_CONFIG_HOME: sandbox.xdg,
    APPDATA: path.join(sandbox.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(sandbox.home, 'AppData', 'Local'),
    TMPDIR: sandbox.root,
    TEMP: sandbox.root,
    TMP: sandbox.root,
    TERM: 'xterm-256color',
    ...extra,
  });
  return env;
}

/**
 * Run the TUI under a real PTY with scripted keys.
 * @param {import('node:test').TestContext} t
 * @param {ReturnType<typeof createSandbox>} sb
 * @param {Array<{wait?:string,send?:string,timeout?:number,sleep?:number}>} steps
 */
function runPty(t, sb, args, steps, options = {}) {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return null;
  }
  const stepDir = tempDir(t, 'sk-pty-steps-');
  const stepsFile = path.join(stepDir, 'steps.json');
  writeFileSync(stepsFile, JSON.stringify(steps, null, 2));
  const logPath = options.log ?? path.join(sb.root, `pty-${options.name ?? 'run'}.log`);
  const env = ptyEnv(sb, options.env ?? {});
  const driver = spawnSync(
    process.env.PYTHON || 'python3',
    [
      PTY_DRIVER,
      '--cwd',
      options.cwd ?? sb.project,
      '--cols',
      String(options.cols ?? 80),
      '--rows',
      String(options.rows ?? 24),
      '--log',
      logPath,
      '--steps',
      stepsFile,
      '--timeout',
      String(options.timeout ?? 30),
      '--',
      process.execPath,
      CLI_PATH,
      ...args,
    ],
    {
      encoding: 'utf8',
      env,
      timeout: options.spawnTimeout ?? 120_000,
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  if (driver.error && /** @type {NodeJS.ErrnoException} */ (driver.error).code === 'ENOENT') {
    t.skip('python3 is required for the pseudo-terminal TUI tests');
    return null;
  }
  assert.equal(driver.status, 0, `PTY driver failed:\n${driver.stderr}\n${driver.stdout}`);
  const lines = driver.stdout.trim().split('\n');
  let parsed;
  try {
    parsed = JSON.parse(lines[lines.length - 1]);
  } catch {
    assert.fail(`PTY driver returned non-JSON output:\n${driver.stdout}\n${driver.stderr}`);
  }
  if (!parsed.ok) {
    assert.fail(
      `PTY scenario "${options.name ?? ''}" failed: ${parsed.error}\n` +
        `tail:\n${parsed.tail ?? ''}\nlog: ${logPath}`,
    );
  }
  parsed.log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
  if (process.env.SK_PTY_LOG) {
    appendFileSync(
      process.env.SK_PTY_LOG,
      `\n===== ${options.name ?? 'scenario'} (exit=${parsed.exitCode}, signal=${parsed.signal}) =====\n` +
        `${parsed.log}\n`,
    );
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// 1. Install flow through the full TUI
// ---------------------------------------------------------------------------

test('PTY: install flow walks main -> scope -> skills -> agents -> preview -> execute -> result -> main and exits cleanly with q', (t) => {
  const sb = createSandbox(t, 'sk-pty-install-');
  const steps = [
    { wait: '@koco-co/skills' },
    { wait: 'Install skills', send: '\r' },
    { wait: 'Install skills — Select scope', send: '\r' },
    { wait: 'Install skills — Select skills' },
    { wait: `Selected ${EXPECTED_SELECTED} / ${TOTAL_SKILLS} skill(s)`, send: '\r' },
    { wait: 'Install skills — Select agents' },
    { wait: '[ ] claude', send: '\x1b[B' },
    { wait: 'claude', send: ' ' },
    { wait: '[x] claude', send: '\r' },
    { wait: 'Install preview' },
    { wait: 'Proceed with install? [y/N]', send: '\r' },
    { wait: 'Install skills — Select agents', send: '\r' },
    { wait: 'Install preview', send: 'y' },
    { wait: 'Install complete' },
    { wait: 'Enter main menu', send: '\r' },
    { wait: '@koco-co/skills', send: 'q' },
  ];
  // Full install copies every snapshot Skill into two directories (archify alone is ~28 MB), so allow more time.
  const run = runPty(t, sb, [], steps, { name: 'install', timeout: 120, spawnTimeout: 300_000 });
  if (!run) return;
  assert.equal(run.exitCode, 0, 'q exits with 0');
  assert.equal(run.signal, null);

  // Both .agents/skills and .claude/skills received every compatible Skill.
  const agentsDir = path.join(sb.project, '.agents', 'skills');
  const claudeDir = path.join(sb.project, '.claude', 'skills');
  assert.ok(existsSync(agentsDir), '.agents/skills exists');
  assert.ok(existsSync(claudeDir), '.claude/skills exists');
  const agentsEntries = readdirSync(agentsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const claudeEntries = readdirSync(claudeDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const expectedNames = COMPATIBLE_SKILLS.map((skill) => skill.name).sort();
  assert.deepEqual(agentsEntries, expectedNames);
  assert.deepEqual(claudeEntries, expectedNames);
  for (const name of expectedNames) {
    assert.ok(
      existsSync(path.join(agentsDir, name, 'SKILL.md')),
      `installed SKILL.md present for ${name}`,
    );
  }

  // Terminal control sequences: alternate screen, cursor hide/show, colors, and restore at exit.
  assert.match(run.log, /\x1b\[\?1049h/, 'enters alternative screen');
  assert.match(run.log, /\x1b\[\?1049l/, 'leaves alternative screen on exit');
  assert.match(run.log, /\x1b\[\?25l/, 'hides cursor while drawing');
  assert.match(run.log, /\x1b\[\?25h/, 'restores cursor on exit');
  assert.match(run.log, /\x1b\[[0-9;]*m/, 'emits SGR color codes in a color-capable TTY');
  assert.ok(run.log.includes('Install complete'), 'result screen title was rendered');
  assert.ok(run.log.includes('[x] claude'), 'claude checkbox was toggled');
  assert.ok(run.log.includes('[!] ') || run.log.includes('Selected'), 'selection summary rendered');

  // Visible-screen regression: raw text appearing before an erase sequence is
  // not enough. The final alternate-screen frame must still show the menu.
  const visibleScreens = renderAltScreens(run.log, { cols: 80, rows: 24 });
  const visibleMain = visibleScreens.at(-1) ?? '';
  assert.match(visibleMain, /@koco-co\/skills/, 'main menu banner is visible in the rendered screen');
  assert.match(visibleMain, /\/ ___\|/, 'ASCII banner is visible in the rendered screen');
  assert.match(visibleMain, /Install skills/, 'main menu items are visible in the rendered screen');
  assert.match(visibleMain, /Quit/, 'main menu quit item is visible in the rendered screen');
});

// ---------------------------------------------------------------------------
// 2. Update flow with local modification
// ---------------------------------------------------------------------------

test('PTY: update flow lists modified installs with a warning, preview returns on Enter and y updates the files', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-update-');
  const skill = COMPATIBLE_SKILLS[0];
  if (!skill) {
    t.skip('snapshot has no compatible skill for this platform');
    return;
  }
  const env = sandboxEnv({ root: sb.root, home: sb.home, xdg: sb.xdg });
  const installRun = runCli(['install', '--yes', '--skill', skill.name], { cwd: sb.project, env });
  assert.equal(installRun.status, 0, installRun.stderr);
  const installed = path.join(sb.project, '.agents', 'skills', skill.name, 'SKILL.md');
  const snapshotSkill = readFileSync(
    path.join(REPO_ROOT, 'cli', 'assets', 'skills', skill.group, skill.name, 'SKILL.md'),
    'utf8',
  );
  writeFileSync(installed, `${snapshotSkill}\nlocal modification before update\n`);

  const steps = [
    { wait: '@koco-co/skills' },
    { wait: 'Update skills', send: '3' },
    { wait: 'Update skills — Select scope' },
    { wait: 'Step 1/3', send: '\r' },
    { wait: 'Update skills — Select skills' },
    { wait: 'Updating overwrites local changes' },
    { wait: `Selected 1 / 1 differing skill(s)`, send: '\r' },
    { wait: 'Update preview' },
    { wait: 'Proceed with update? [y/N]', send: '\r' },
    { wait: 'Update skills — Select skills', send: '\r' },
    { wait: 'Update preview', send: 'y' },
    { wait: 'Update complete' },
    { wait: 'Enter main menu', send: '\r' },
    { wait: '@koco-co/skills', send: 'q' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'update', cwd: sb.project });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  assert.ok(run.log.includes('Update preview'), 'preview screen shown');
  assert.ok(run.log.includes('Updating overwrites local changes'), 'local modification warning shown');
  assert.equal(readFileSync(installed, 'utf8'), snapshotSkill, 'file updated to snapshot content');
  assert.match(run.log, /\x1b\[\?1049l/, 'terminal restored');
});

// ---------------------------------------------------------------------------
// 3. Uninstall flow: [y/N] extra confirmation cancels on Enter, Ctrl+C exits 130
// ---------------------------------------------------------------------------

test('PTY: uninstall extra confirmation defaults to No (Enter returns to preview), and Ctrl+C exits 130 leaving the file intact', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-uninstall-cancel-');
  const skill = COMPATIBLE_SKILLS[0];
  if (!skill) {
    t.skip('snapshot has no compatible skill for this platform');
    return;
  }
  const env = sandboxEnv({ root: sb.root, home: sb.home, xdg: sb.xdg });
  const installRun = runCli(['install', '--yes', '--skill', skill.name], { cwd: sb.project, env });
  assert.equal(installRun.status, 0, installRun.stderr);
  const installedDir = path.join(sb.project, '.agents', 'skills', skill.name);
  const installedFile = path.join(installedDir, 'SKILL.md');
  const modifiedContent = `${readFileSync(installedFile, 'utf8')}\nlocal change before uninstall\n`;
  writeFileSync(installedFile, modifiedContent);

  const steps = [
    { wait: '@koco-co/skills' },
    { send: '2' },
    { wait: 'Uninstall skills — Select scope', send: '\r' },
    { wait: 'Uninstall skills — Select skills', send: '\r' },
    { wait: 'Uninstall skills — Select locations', send: '\r' },
    { wait: 'Uninstall preview' },
    { wait: 'This cannot be undone. [y/N]', send: 'y' },
    { wait: 'Confirm removing modified skills' },
    { wait: 'Confirm removal? [y/N]', send: '\r' },
    { wait: 'Uninstall preview' },
    { send: '\x03' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'uninstall-cancel', cwd: sb.project });
  if (!run) return;
  assert.equal(run.exitCode, 130, 'Ctrl+C in the TUI exits with 130');
  assert.equal(run.signal, null);
  assert.ok(run.log.includes('Confirm removing modified skills'), 'extra confirmation screen shown');
  assert.ok(run.log.includes('Y confirm removal'), 'extra confirmation footer shows Y to delete');
  assert.ok(run.log.includes('N/Esc back to preview'), 'extra confirmation footer shows cancel keys');
  assert.ok(existsSync(installedFile), 'cancelling the extra confirmation must not delete the Skill');
  assert.equal(readFileSync(installedFile, 'utf8'), modifiedContent, 'file content untouched on cancel');
  assert.match(run.log, /\x1b\[\?25h/, 'cursor restored on Ctrl+C');
  assert.match(run.log, /\x1b\[\?1049l/, 'alternate screen restored on Ctrl+C');
});

// ---------------------------------------------------------------------------
// 4. Uninstall flow: Y confirms, deletes and returns to main menu
// ---------------------------------------------------------------------------

test('PTY: uninstall extra confirmation with Y deletes the modified Skill, shows result, Enter returns to main, q exits 0', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-uninstall-confirm-');
  const skill = COMPATIBLE_SKILLS[0];
  if (!skill) {
    t.skip('snapshot has no compatible skill for this platform');
    return;
  }
  const env = sandboxEnv({ root: sb.root, home: sb.home, xdg: sb.xdg });
  assert.equal(runCli(['install', '--yes', '--skill', skill.name], { cwd: sb.project, env }).status, 0);
  const installedDir = path.join(sb.project, '.agents', 'skills', skill.name);
  const installedFile = path.join(installedDir, 'SKILL.md');
  writeFileSync(installedFile, `${readFileSync(installedFile, 'utf8')}\nlocal change before delete\n`);

  const steps = [
    { wait: '@koco-co/skills' },
    { send: '2' },
    { wait: 'Uninstall skills — Select scope', send: '\r' },
    { wait: 'Uninstall skills — Select skills', send: '\r' },
    { wait: 'Uninstall skills — Select locations', send: '\r' },
    { wait: 'Uninstall preview' },
    { wait: 'This cannot be undone. [y/N]', send: 'y' },
    { wait: 'Confirm removing modified skills' },
    { wait: 'Confirm removal? [y/N]', send: 'Y' },
    { wait: 'Uninstall complete' },
    { wait: 'Enter main menu', send: '\r' },
    { wait: '@koco-co/skills', send: 'q' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'uninstall-confirm', cwd: sb.project });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  assert.ok(run.log.includes('Uninstall complete'), 'uninstall result screen rendered');
  assert.ok(!existsSync(installedDir), 'confirmed uninstall removed the installed Skill directory');
  assert.ok(!existsSync(installedFile));
});

// ---------------------------------------------------------------------------
// 5. NO_COLOR / --no-color, narrow width and key aliases (j/k, arrows, Esc)
// ---------------------------------------------------------------------------

test('PTY: --no-color and NO_COLOR suppress SGR colors while control sequences still drive the UI', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-nocolor-');
  const steps = [
    { wait: '@koco-co/skills' },
    { wait: 'Install skills', send: 'q' },
  ];
  const run = runPty(t, sb, ['--no-color'], steps, { name: 'no-color-flag', env: {} });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  assert.match(run.log, /\x1b\[\?1049h/, 'control sequences still used');
  assert.ok(!/\x1b\[(?:1|2|22|3[0-7]|9[0-7])m/.test(run.log), 'no SGR color codes with --no-color');

  const sb2 = createSandbox(t, 'sk-pty-nocolor-env-');
  const run2 = runPty(t, sb2, [], steps, { name: 'no-color-env', env: { NO_COLOR: '1' } });
  if (!run2) return;
  assert.equal(run2.exitCode, 0);
  assert.ok(!/\x1b\[(?:1|2|22|3[0-7]|9[0-7])m/.test(run2.log), 'no SGR color codes with NO_COLOR=1');
});

test('PTY: narrow 50-column terminal shows the compact title without the banner and remains usable', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-narrow-');
  const steps = [
    { wait: `@koco-co/skills  v${CLI_VERSION}` },
    { wait: 'Install skills', send: 'q' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'narrow', cols: 50, rows: 24 });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  assert.ok(run.log.includes(`@koco-co/skills  v${CLI_VERSION}`), 'compact title rendered');
  assert.ok(!run.log.includes('/ ___|'), 'ASCII banner hidden below 60 columns');
  assert.ok(!run.log.includes(`${TOTAL_SKILLS} built-in skills`), 'banner subtitle hidden below 60 columns');
});

test('PTY: arrow keys, j/k navigation and Esc/q return keys work in the real terminal loop', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-keys-');
  const steps = [
    { wait: '@koco-co/skills' },
    // Move down twice with j to reach the update row (index 2), then up with arrow key to index 1.
    { send: 'j' },
    { send: 'j' },
    { wait: 'Update skills' },
    { send: '\x1b[A' },
    { wait: 'Uninstall skills' },
    { send: '\r' },
    { wait: 'Uninstall skills — Select scope', send: '\x1b' },
    { wait: '@koco-co/skills', send: '5' },
    { wait: 'Help', send: 'q' },
    { wait: '@koco-co/skills', send: '\x03' },
  ];
  // Note: Enter on index 1 opens uninstall; Esc returns to main. Then 5 opens help; q returns; Ctrl+C exits 130.
  const run = runPty(t, sb, [], steps, { name: 'keys' });
  if (!run) return;
  assert.equal(run.exitCode, 130, 'Ctrl+C on the main menu exits with 130');
  assert.ok(run.log.includes('Uninstall skills — Select scope'), 'Enter on the second row opened uninstall scope');
  assert.ok(
    run.log.includes(`Shortcuts, commands, and examples · v${CLI_VERSION}`),
    'help screen header rendered (the main-menu item description has no version suffix)',
  );
  assert.ok(run.log.includes('Enter/Q/Esc main menu'), 'help screen footer rendered');
});

test('PTY: version (6) and installed list (4) screens render in the real TUI and return to main menu', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-version-list-');
  const steps = [
    { wait: '@koco-co/skills' },
    { send: '6' },
    { wait: 'Version' },
    { wait: `Skills: ${TOTAL_SKILLS}` },
    { wait: `CLI version: ${CLI_VERSION}` },
    { wait: 'Aliases pointing to this CLI', send: 'q' },
    { wait: '@koco-co/skills', send: '4' },
    { wait: 'No installed skills yet' },
    { wait: 'Installed skills' },
    { send: 'q' },
    { wait: '@koco-co/skills', send: 'q' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'version-list' });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  assert.ok(run.log.includes('Version'), 'version screen title rendered');
  assert.ok(run.log.includes(`CLI version: ${CLI_VERSION}`), 'CLI version rendered');
  assert.ok(run.log.includes(`Skills: ${TOTAL_SKILLS}`), 'Skill count rendered');
  assert.ok(run.log.includes('No installed skills yet'), 'empty installed list warning rendered');
  assert.ok(run.log.includes('Installed skills'), 'installed list screen title rendered');
  assert.match(run.log, /\x1b\[\?1049l/, 'terminal restored after quitting');
});

test('PTY: TUI ends cleanly with exit code 130 and restored terminal on Ctrl+C', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  // Ctrl+C is delivered as a raw byte by the PTY driver; a real SIGINT is covered by the
  // interrupt unit/integration tests for the non-TUI path. Here verify Ctrl+C from main menu.
  const sb = createSandbox(t, 'sk-pty-ctrl-c-');
  const steps = [{ wait: '@koco-co/skills' }, { send: '\x03' }];
  const run = runPty(t, sb, [], steps, { name: 'ctrl-c-main' });
  if (!run) return;
  assert.equal(run.exitCode, 130);
  assert.match(run.log, /\x1b\[\?25h/);
  assert.match(run.log, /\x1b\[\?1049l/);
});

// ---------------------------------------------------------------------------
// 6. Snapshot sanity used by the PTY scenarios
// ---------------------------------------------------------------------------

test('PTY: single-flow `sk install claude` opens preview directly; q cancels (130), y installs and exits 0', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const skill = COMPATIBLE_SKILLS[0];
  if (!skill) {
    t.skip('snapshot has no compatible skill for this platform');
    return;
  }
  const sbCancel = createSandbox(t, 'sk-pty-single-cancel-');
  const cancelRun = runPty(
    t,
    sbCancel,
    ['install', 'claude', '--skill', skill.name],
    [{ wait: 'Install preview' }, { wait: 'n/q/Esc cancel' }, { wait: 'Proceed with install? [y/N]', send: 'q' }],
    { name: 'single-install-cancel', cwd: sbCancel.project },
  );
  if (!cancelRun) return;
  assert.equal(cancelRun.exitCode, 130, 'backing out of single-flow preview exits 130');
  assert.ok(!existsSync(path.join(sbCancel.project, '.agents', 'skills', skill.name)), 'nothing written on cancel');
  assert.ok(!existsSync(path.join(sbCancel.project, '.claude', 'skills', skill.name)), 'nothing written on cancel');

  const sbOk = createSandbox(t, 'sk-pty-single-ok-');
  const okRun = runPty(
    t,
    sbOk,
    ['install', 'claude', '--skill', skill.name],
    [
      { wait: 'Install preview' },
      { wait: 'Proceed with install? [y/N]', send: 'y' },
      { wait: 'Install complete' },
      { wait: 'Enter/Q/Esc quit', send: '\r' },
    ],
    { name: 'single-install-ok', cwd: sbOk.project },
  );
  if (!okRun) return;
  assert.equal(okRun.exitCode, 0, 'Enter on single-flow result exits directly with report exit code');
  assert.ok(existsSync(path.join(sbOk.project, '.agents', 'skills', skill.name, 'SKILL.md')));
  assert.ok(existsSync(path.join(sbOk.project, '.claude', 'skills', skill.name, 'SKILL.md')));
});

test('PTY: install-skills opens full description drawer with d and closes with Esc before going back', (t) => {
  if (PTY_UNAVAILABLE) {
    t.skip(PTY_UNAVAILABLE);
    return;
  }
  const sb = createSandbox(t, 'sk-pty-detail-drawer-');
  const firstSkill = SNAPSHOT.skills[0];
  assert.ok(firstSkill, 'snapshot has at least one skill');
  const steps = [
    { wait: '@koco-co/skills', send: '1' },
    { wait: 'Install skills — Select scope', send: '\r' },
    { wait: 'Install skills — Select skills' },
    { wait: 'd detail', send: '\x1b[B' },
    // Move down from first group header to first skill row, then press d to open drawer.
    { send: 'd' },
    { wait: 'd/Esc close' },
    { wait: `[${firstSkill.group}] ${firstSkill.name}` },
    // First Esc closes the drawer without leaving install-skills.
    { send: '\x1b' },
    { wait: 'd detail' },
    // Second Esc returns to install-scope; third Esc returns to main menu; q quits.
    { send: '\x1b' },
    { wait: 'Install skills — Select scope', send: '\x1b' },
    { wait: '@koco-co/skills', send: 'q' },
  ];
  const run = runPty(t, sb, [], steps, { name: 'detail-drawer', cols: 120, rows: 32 });
  if (!run) return;
  assert.equal(run.exitCode, 0);
  const plainLog = run.log.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  assert.ok(plainLog.includes('d/Esc close'), 'footer switches to d/Esc close while drawer is open');
  assert.ok(plainLog.includes(`[${firstSkill.group}] ${firstSkill.name}`), 'drawer displays selected skill header');
  assert.match(run.log, /\x1b\[\?1049l/, 'terminal restored after quitting');
});

test('PTY fixture sanity: real snapshot is loadable and has compatible skills to drive', () => {
  assert.ok(Array.isArray(SNAPSHOT.skills) && SNAPSHOT.skills.length > 0);
  assert.ok(EXPECTED_SELECTED > 0, 'at least one snapshot Skill is compatible with this platform');
  assert.ok(COMPATIBLE_SKILLS.every((skill) => typeof skill.group === 'string' && typeof skill.name === 'string'));
});
