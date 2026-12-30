import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { parseArgs } from '../dist/args.js';
import { runSelfUpdate } from '../dist/commands/self-update.js';
import { promptConfirm, promptHomeConfirm } from '../dist/confirm.js';
import { AppError, defaultExitCode, describeFsError, errorInfoFromUnknown } from '../dist/errors.js';
import { createRuntime } from '../dist/runtime.js';
import { detectSelfUpdate } from '../dist/self-update.js';
import { loadSnapshot } from '../dist/snapshot.js';
import { resolveColorEnabled } from '../dist/style.js';
import { helpBody, resultBody } from '../dist/tui/render.js';
import {
  groupedPlanLineCount,
  helpBodyLineCount,
  resultBodyLineCount,
  uninstallExtraLineCount,
  uninstallPreviewLineCount,
} from '../dist/tui/state/helpers.js';
import {
  conflictOptionsFor,
  installPreviewFor,
  uninstallConflictOptions,
  uninstallPreviewFor,
} from '../dist/tui/state/plans.js';
import { FALLBACK_VERSION } from '../dist/version.js';
import { REPO_ROOT, createFixtureSnapshot, createSandbox } from './helpers/cli.mjs';

function makeStreamRuntime(overrides = {}) {
  const stdin = overrides.stdin ?? new PassThrough();
  const stdout = overrides.stdout ?? new PassThrough();
  const stderr = overrides.stderr ?? new PassThrough();
  let out = '';
  let err = '';
  stdout.setEncoding('utf8');
  stderr.setEncoding('utf8');
  stdout.on('data', (chunk) => {
    out += chunk;
  });
  stderr.on('data', (chunk) => {
    err += chunk;
  });
  const runtime = createRuntime({
    cwd: '/tmp/project',
    home: '/tmp/home',
    env: {},
    platform: process.platform,
    stdin,
    stdout,
    stderr,
    isTTY: false,
    ...overrides,
  });
  return {
    runtime,
    stdin,
    stdout: () => out,
    stderr: () => err,
  };
}

test('errors: defaultExitCode, describeFsError and errorInfoFromUnknown respect debug override', () => {
  assert.equal(defaultExitCode('E_USAGE'), 2);
  assert.equal(defaultExitCode('E_UNKNOWN_GROUP'), 2);
  assert.equal(defaultExitCode('E_CONFLICT'), 3);
  assert.equal(defaultExitCode('E_INVALID_TARGET'), 3);
  assert.equal(defaultExitCode('E_CANCELLED'), 130);
  assert.equal(defaultExitCode('E_IO'), 1);

  const busy = Object.assign(new Error('/secret/path busy'), { code: 'EBUSY', skAttempts: 3 });
  assert.deepEqual(describeFsError(busy), {
    code: 'EBUSY',
    message: 'EBUSY: Resource busy (retried 3 times)',
  });
  assert.deepEqual(describeFsError(new Error('boom')), {
    code: 'E_IO',
    message: 'E_IO: Operation failed',
  });

  const appErr = new AppError('E_CONFLICT', 'already exists', { skill: 'demo', path: '.agents/skills/demo' });
  assert.deepEqual(errorInfoFromUnknown(appErr), {
    code: 'E_CONFLICT',
    message: 'already exists',
    skill: 'demo',
    path: '.agents/skills/demo',
  });

  const prev = process.env.SK_DEBUG;
  process.env.SK_DEBUG = '1';
  try {
    const rawErr = new Error('raw detail');
    const suppressed = errorInfoFromUnknown(rawErr, { code: 'E_IO', message: 'failed', debug: false });
    assert.equal(suppressed.message, 'E_IO: failed');
    const enabled = errorInfoFromUnknown(rawErr, { code: 'E_IO', message: 'failed', debug: true });
    assert.equal(enabled.message, 'E_IO: failed (raw detail)');
  } finally {
    if (prev === undefined) delete process.env.SK_DEBUG;
    else process.env.SK_DEBUG = prev;
  }
});

test('style: resolveColorEnabled matrix honors --no-color, NO_COLOR, TERM=dumb and isTTY', () => {
  assert.equal(resolveColorEnabled({ env: {}, stream: { isTTY: true } }), true);
  assert.equal(resolveColorEnabled({ env: {}, stream: { isTTY: false } }), false);
  assert.equal(resolveColorEnabled({ noColor: true, env: {}, stream: { isTTY: true } }), false);
  assert.equal(resolveColorEnabled({ env: { NO_COLOR: '1' }, stream: { isTTY: true } }), false);
  assert.equal(resolveColorEnabled({ env: { NO_COLOR: '' }, stream: { isTTY: true } }), true);
  assert.equal(resolveColorEnabled({ env: { TERM: 'dumb' }, stream: { isTTY: true } }), false);
});

test('confirm: promptConfirm handles default, y/yes, n and SIGINT cancellation', { timeout: 5000 }, async () => {
  {
    const { runtime, stdin } = makeStreamRuntime({ isTTY: false });
    const pending = promptConfirm(runtime, 'Proceed?', true);
    stdin.end('\n');
    assert.equal(await pending, true);
  }
  {
    const { runtime, stdin } = makeStreamRuntime({ isTTY: false });
    const pending = promptConfirm(runtime, 'Proceed?', false);
    stdin.end('YES\n');
    assert.equal(await pending, true);
  }
  {
    const { runtime, stdin } = makeStreamRuntime({ isTTY: false });
    const pending = promptHomeConfirm(runtime);
    stdin.end('no\n');
    assert.equal(await pending, false);
  }
  {
    const { runtime, stdin } = makeStreamRuntime({ isTTY: true });
    const pending = promptConfirm(runtime, 'Proceed?', false);
    await new Promise((resolve) => setImmediate(resolve));
    stdin.write('\x03');
    await assert.rejects(() => pending, (err) => err instanceof AppError && err.code === 'E_CANCELLED');
  }
});

test('self-update: local directory named npm is treated as local, not global', () => {
  const plan = detectSelfUpdate({
    argv: ['node', '/work/npm/node_modules/.bin/sk'],
    env: {},
    platform: 'linux',
    cwd: '/work/npm',
    moduleDir: '/work/npm/node_modules/@koco-co/skills/dist',
  });
  assert.equal(plan.kind, 'local');
  assert.equal(plan.manager, 'npm');
});

test('commands/self-update: validates confirmation, supports dry-run and handles source/npx modes', async (t) => {
  const sb = createSandbox(t, 'sk-self-update-');
  const { options: noConfirm } = parseArgs(['update', '--self', '--json']);
  const r1 = makeStreamRuntime({ cwd: sb.project, home: sb.home, env: { ...sb.env, npm_command: 'exec' } });
  assert.equal(await runSelfUpdate(noConfirm, r1.runtime), 2);
  assert.equal(JSON.parse(r1.stdout()).errors[0].code, 'E_CONFIRM_REQUIRED');

  const { options: dryRun } = parseArgs(['update', '--self', '--dry-run', '--json']);
  const r2 = makeStreamRuntime({ cwd: sb.project, home: sb.home, env: { ...sb.env, npm_command: 'exec' } });
  assert.equal(await runSelfUpdate(dryRun, r2.runtime), 0);
  const dryJson = JSON.parse(r2.stdout());
  assert.equal(dryJson.ok, true);
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.self.executed, false);
  assert.equal(dryJson.self.kind, 'npx');

  const { options: runYes } = parseArgs(['update', '--self', '--yes', '--json']);
  const r3 = makeStreamRuntime({
    cwd: sb.project,
    home: sb.home,
    argv: ['--self', '--yes', '--json'],
    env: sb.env,
  });
  assert.equal(await runSelfUpdate(runYes, r3.runtime), 0);
  const sourceJson = JSON.parse(r3.stdout());
  assert.equal(sourceJson.ok, true);
  assert.equal(sourceJson.self.executed, false);
  assert.equal(sourceJson.self.kind, 'unknown');
});

test('tui helpers: force propagation, conflict cancel labels and exact scroll line counts', (t) => {
  const sb = createSandbox(t, 'sk-tui-helpers-');
  const assetsDir = createFixtureSnapshot(path.join(sb.root, 'assets'), [
    { name: 'alpha', group: 'dev', description: 'Alpha skill' },
    { name: 'beta', group: 'docs', description: 'Beta skill' },
  ]);
  const snapshot = loadSnapshot(assetsDir);
  const envProject = { scope: 'project', cwd: sb.project, home: sb.home, env: sb.env };
  const envGlobal = { scope: 'global', cwd: sb.project, home: sb.home, env: sb.env };
  const targetDir = path.join(sb.project, '.agents', 'skills', 'alpha');
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(path.join(targetDir, 'SKILL.md'), '---\nname: alpha\ndescription: modified\n---\n');

  const baseCtx = {
    snapshot,
    envProject,
    envGlobal,
    version: '0.3.0',
    cliName: 'sk',
    nodeVersion: process.versions.node,
    platform: process.platform,
    columns: 60,
    rows: 20,
  };

  const withoutForce = installPreviewFor({ ...baseCtx, force: false }, 'project', ['alpha', 'beta'], false);
  assert.equal(withoutForce.items.find((i) => i.skill === 'alpha')?.action, 'conflict');
  const withForce = installPreviewFor({ ...baseCtx, force: true }, 'project', ['alpha', 'beta'], false);
  assert.equal(withForce.items.find((i) => i.skill === 'alpha')?.action, 'install');
  assert.equal(withForce.items.find((i) => i.skill === 'alpha')?.overwrite, true);

  const uninstallNoForce = uninstallPreviewFor({ ...baseCtx, force: false }, 'project', ['alpha'], ['agents']);
  assert.equal(uninstallNoForce.items[0].requiresExtraConfirm, true);
  const uninstallForce = uninstallPreviewFor({ ...baseCtx, force: true }, 'project', ['alpha'], ['agents']);
  assert.equal(uninstallForce.items[0].requiresExtraConfirm, false);

  assert.equal(groupedPlanLineCount(withForce), 6); // 2 groups + 2 skills + 2 target dirs
  assert.equal(uninstallPreviewLineCount(uninstallNoForce), 1);
  assert.equal(uninstallExtraLineCount(uninstallNoForce), 1);
  assert.equal(uninstallExtraLineCount(uninstallForce), 0);

  const report = {
    command: 'uninstall',
    ok: true,
    dryRun: false,
    scope: 'project',
    plan: uninstallNoForce,
    exitCode: 0,
    errors: [],
    results: [
      {
        skill: 'alpha',
        group: 'dev',
        agent: 'universal',
        locationKind: 'agents',
        targetPath: targetDir,
        displayPath: '.agents/skills/alpha',
        dirDisplay: '.agents/skills',
        action: 'removed',
        warning: 'backup leftover',
      },
    ],
  };
  assert.equal(resultBodyLineCount(report), resultBody(report, false, 60).length);
  assert.equal(helpBodyLineCount(60), helpBody(baseCtx).length);

  const conflictItem = withoutForce.items.find((i) => i.skill === 'alpha');
  assert.equal(conflictOptionsFor(conflictItem, false).at(-1).label, 'Cancel and return to menu');
  assert.equal(conflictOptionsFor(conflictItem, true).at(-1).label, 'Cancel install');
  assert.equal(uninstallConflictOptions(false).at(-1).label, 'Cancel and return to menu');
  assert.equal(uninstallConflictOptions(true).at(-1).label, 'Cancel uninstall');
});

test('version: FALLBACK_VERSION stays in sync with package.json version', () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(FALLBACK_VERSION, pkg.version);
});
