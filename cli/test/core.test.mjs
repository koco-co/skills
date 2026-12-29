import assert from 'node:assert/strict';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { rename as fsRename } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { resolveLocationDir } from '../dist/agents.js';
import { parseArgs } from '../dist/args.js';
import {
  DEFAULT_RETRY_DELAYS_MS,
  cleanupOnInterruptSync,
  executePlan,
  exitCodeForErrors,
  isTransientFsError,
  renameWithRetry,
} from '../dist/executor.js';
import {
  isInterrupted,
  markInterrupted,
  registerBackup,
  registerTempDir,
  resetInterruptState,
} from '../dist/interrupt.js';
import {
  buildInstallPlan,
  buildUninstallPlan,
  buildUpdatePlan,
  selectSkills,
} from '../dist/plan.js';
import { buildReportJson, formatReportText } from '../dist/output.js';
import {
  buildSelfReport,
  detectSelfUpdate,
  formatSelfText,
} from '../dist/self-update.js';
import { isPlatformCompatible, loadSnapshot, parseSnapshotObject, platformRestrictionLabel } from '../dist/snapshot.js';
import { buildListRows, diffSummaryText, inspectTarget } from '../dist/status.js';
import {
  IS_WINDOWS,
  createFixtureSnapshot,
  createSandbox,
  listDir,
  projectSkillPath,
  tempDir,
  writeSkillDir,
} from './helpers/cli.mjs';

function makeFixture(t) {
  const assetsDir = path.join(tempDir(t, 'sk-fixture-assets-'), 'assets');
  createFixtureSnapshot(assetsDir, [
    {
      name: 'alpha',
      group: 'group-a',
      description: 'Alpha fixture skill',
      files: {
        'scripts/run.sh': { content: '#!/bin/sh\necho alpha\n', exec: true },
        'assets/data.txt': 'alpha data\n',
      },
    },
    { name: 'beta', group: 'group-a', description: 'Beta fixture skill' },
    {
      name: 'gamma',
      group: 'group-b',
      description: 'Gamma fixture skill',
      platforms: ['darwin'],
      files: { 'references/notes.md': 'gamma notes\n' },
    },
  ]);
  const snapshot = loadSnapshot(assetsDir);
  return { assetsDir, snapshot };
}

function projectEnv(sandbox) {
  return { scope: 'project', cwd: sandbox.project, home: sandbox.home, xdgConfigHome: sandbox.xdg };
}

function globalEnv(sandbox) {
  return { scope: 'global', cwd: sandbox.project, home: sandbox.home, xdgConfigHome: sandbox.xdg };
}

test('snapshot manifest preserves executable bits and validates metadata', (t) => {
  const { snapshot } = makeFixture(t);
  assert.equal(snapshot.skills.length, 3);
  const alpha = snapshot.getSkill('alpha');
  const manifest = snapshot.manifest(alpha);
  assert.equal(manifest.files.get('scripts/run.sh').exec, !IS_WINDOWS);
  assert.equal(manifest.files.get('assets/data.txt').exec, false);
  assert.ok(manifest.files.has('SKILL.md'));

  assert.equal(isPlatformCompatible(['darwin'], 'darwin'), true);
  assert.equal(isPlatformCompatible(['darwin'], 'linux'), false);
  assert.equal(isPlatformCompatible([], 'linux'), true);
  assert.equal(isPlatformCompatible(['linux', 'win32'], 'win32'), true);
  assert.equal(platformRestrictionLabel(['darwin']), 'macOS only');
  assert.equal(platformRestrictionLabel([]), null);

  assert.throws(() => parseSnapshotObject({ schemaVersion: 2, commit: 'x', generatedAt: 'y', skills: [] }), /E_SNAPSHOT|Unsupported/);
  assert.throws(() => parseSnapshotObject({ schemaVersion: 1, commit: 'x', generatedAt: 'y', skills: [{ name: 'a', group: 'g', description: 'd', platforms: [] }, { name: 'a', group: 'g', description: 'd', platforms: [] }] }), /Duplicate/);
});

test('four target states: missing, same, differs and invalid', (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const alpha = snapshot.getSkill('alpha');
  const manifest = snapshot.manifest(alpha);
  const target = projectSkillPath(sandbox.project, 'alpha');

  // missing
  assert.equal(inspectTarget(alpha, manifest, target).status, 'missing');

  // install then same
  const plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'] });
  return executePlan(plan, { snapshot, env }).then(async () => {
    assert.equal(inspectTarget(alpha, manifest, target).status, 'same');
    if (!IS_WINDOWS) {
      const mode = statSync(path.join(target, 'scripts', 'run.sh')).mode;
      assert.ok((mode & 0o111) !== 0, 'executable bit should be preserved');
    }

    // ignored system metadata does not make the tree differ
    writeFileSync(path.join(target, '.DS_Store'), 'junk');
    mkdirSync(path.join(target, '__pycache__'), { recursive: true });
    writeFileSync(path.join(target, '__pycache__', 'x.pyc'), 'junk');
    assert.equal(inspectTarget(alpha, manifest, target).status, 'same');
    rmSync(path.join(target, '.DS_Store'));
    rmSync(path.join(target, '__pycache__'), { recursive: true, force: true });

    // differs (content)
    writeFileSync(path.join(target, 'assets', 'data.txt'), 'local change\n');
    const differs = inspectTarget(alpha, manifest, target);
    assert.equal(differs.status, 'differs');
    assert.deepEqual(differs.counts, { added: 0, modified: 1, removed: 0 });

    // differs (added / removed)
    writeFileSync(path.join(target, 'extra.txt'), 'extra\n');
    rmSync(path.join(target, 'scripts', 'run.sh'));
    const counts = inspectTarget(alpha, manifest, target).counts;
    assert.deepEqual(counts, { added: 1, modified: 1, removed: 1 });

    // invalid: exec-bit-only difference counts as modified
    writeFileSync(path.join(target, 'assets', 'data.txt'), 'alpha data\n');
    writeFileSync(path.join(target, 'scripts', 'run.sh'), '#!/bin/sh\necho alpha\n');
    if (!IS_WINDOWS) {
      chmodSync(path.join(target, 'scripts', 'run.sh'), 0o644);
      const execDiff = inspectTarget(alpha, manifest, target);
      assert.equal(execDiff.status, 'differs');
      assert.equal(execDiff.counts.modified, 1);
      chmodSync(path.join(target, 'scripts', 'run.sh'), 0o755);
    }
    rmSync(path.join(target, 'extra.txt'));

    // invalid: symlink
    const realDir = path.join(sandbox.root, 'real-alpha');
    writeSkillDir(realDir, 'alpha');
    rmSync(target, { recursive: true, force: true });
    symlinkSync(realDir, target, IS_WINDOWS ? 'junction' : 'dir');
    assert.equal(inspectTarget(alpha, manifest, target).status, 'invalid');
    assert.equal(inspectTarget(alpha, manifest, target).reason, 'symlink');
    rmSync(target, { recursive: true, force: true });

    // invalid: regular file
    writeFileSync(target, 'not a directory');
    assert.equal(inspectTarget(alpha, manifest, target).reason, 'not-directory');
    rmSync(target);

    // invalid: missing SKILL.md
    mkdirSync(target, { recursive: true });
    assert.equal(inspectTarget(alpha, manifest, target).reason, 'missing-skill-md');

    // invalid: unparseable SKILL.md
    writeFileSync(path.join(target, 'SKILL.md'), '# no frontmatter\n');
    assert.equal(inspectTarget(alpha, manifest, target).reason, 'invalid-skill-md');
    rmSync(target, { recursive: true, force: true });
  });
});

test('install plan protects differing targets; --force overwrites but never invalid targets', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const target = projectSkillPath(sandbox.project, 'alpha');

  // conflict without --force
  let plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'] });
  assert.equal(plan.items[0].action, 'install');
  await executePlan(plan, { snapshot, env });
  writeFileSync(path.join(target, 'assets', 'data.txt'), 'locally modified\n');

  plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'] });
  assert.equal(plan.items[0].action, 'conflict');
  assert.equal(plan.items[0].conflictCode, 'E_CONFLICT');
  let report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(report.ok, false);
  assert.equal(report.results[0].action, 'conflict');
  assert.equal(report.errors[0].code, 'E_CONFLICT');
  assert.equal(readFileSync(path.join(target, 'assets', 'data.txt'), 'utf8'), 'locally modified\n');

  // --force overwrites differing targets
  plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'install');
  assert.equal(plan.items[0].overwrite, true);
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 0);
  assert.equal(report.results[0].action, 'installed');
  assert.equal(readFileSync(path.join(target, 'assets', 'data.txt'), 'utf8'), 'alpha data\n');
  assert.deepEqual(listDir(path.dirname(target)).filter((n) => n.startsWith('.')), []);

  // extra empty directory still counts as differs and describes structure mismatch
  const targetAlpha = projectSkillPath(sandbox.project, 'alpha');
  const emptyDir = path.join(targetAlpha, 'extra-empty-dir');
  mkdirSync(emptyDir, { recursive: true });
  const emptyDiff = inspectTarget(snapshot.getSkill('alpha'), snapshot.manifest(snapshot.getSkill('alpha')), targetAlpha);
  assert.equal(emptyDiff.status, 'differs');
  assert.deepEqual(emptyDiff.counts, { added: 0, modified: 0, removed: 0 });
  assert.equal(diffSummaryText(emptyDiff.counts), 'directory structure differs');
  rmSync(emptyDir, { recursive: true, force: true });

  // install dry-run with mixed new (beta) and overwrite (alpha) reports separate counts
  writeFileSync(path.join(targetAlpha, 'assets', 'data.txt'), 'modified for dry-run\n');
  const mixedPlan = buildInstallPlan({ snapshot, env, skillNames: ['alpha', 'beta'], force: true });
  const mixedReport = await executePlan(mixedPlan, { snapshot, env, dryRun: true });
  const mixedText = formatReportText(mixedReport);
  assert.match(mixedText, /would install 1, overwrite 1/);
  assert.ok(!mixedText.includes('would install 2'));

  // invalid targets are conflicts even with --force
  rmSync(target, { recursive: true, force: true });
  writeFileSync(target, 'a regular file blocks this path');
  plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'conflict');
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(report.results[0].action, 'conflict');
  assert.equal(report.results[0].error.code, 'E_INVALID_TARGET');
  assert.equal(readFileSync(target, 'utf8'), 'a regular file blocks this path');
  rmSync(target);

  // symlink target is invalid even with --force
  const realDir = path.join(sandbox.root, 'real-alpha');
  writeSkillDir(realDir, 'alpha');
  symlinkSync(realDir, target, IS_WINDOWS ? 'junction' : 'dir');
  plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'conflict');
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(lstatSync(target).isSymbolicLink(), true);
  assert.equal(existsSync(path.join(realDir, 'SKILL.md')), true);
});

test('duplicate and unknown skill names are usage errors', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);

  assert.throws(
    () => selectSkills(snapshot, ['alpha', 'alpha'], 'install'),
    (error) => error.code === 'E_DUPLICATE_SKILL' && error.exitCode === 2,
  );
  assert.throws(
    () => buildInstallPlan({ snapshot, env, skillNames: ['alpha', 'alpha'] }),
    (error) => error.code === 'E_DUPLICATE_SKILL' && error.exitCode === 2,
  );
  assert.throws(
    () => buildUpdatePlan({ snapshot, env, skillNames: ['alpha', 'alpha'] }),
    (error) => error.code === 'E_DUPLICATE_SKILL' && error.exitCode === 2,
  );
  assert.throws(
    () => buildUninstallPlan({ snapshot, env, skillNames: ['does-not-exist'] }),
    (error) => error.code === 'E_UNKNOWN_SKILL' && error.exitCode === 2,
  );
});

test('dry-run plans every action but writes nothing', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const plan = buildInstallPlan({ snapshot, env });

  const report = await executePlan(plan, { snapshot, env, dryRun: true });
  assert.equal(report.exitCode, 0);
  assert.equal(report.dryRun, true);
  assert.deepEqual(report.results.map((r) => r.action), ['installed', 'installed', 'installed']);
  assert.ok(report.results.every((r) => r.reason === 'dry-run'));
  assert.equal(existsSync(path.join(sandbox.project, '.agents')), false);

  // Uninstall dry-run also writes nothing.
  await executePlan(plan, { snapshot, env });
  const uninstall = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'] });
  const uninstallReport = await executePlan(uninstall, { snapshot, env, dryRun: true });
  assert.equal(uninstallReport.exitCode, 0);
  assert.equal(uninstallReport.results[0].action, 'removed');
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'alpha')), true);
});

test('uninstall semantics: same/removed, differs requires --force or extra confirmation, foreign and invalid never deleted', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const alphaPath = projectSkillPath(sandbox.project, 'alpha');
  const betaPath = projectSkillPath(sandbox.project, 'beta');

  // Fresh install of alpha and beta.
  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['alpha', 'beta'] }), { snapshot, env });
  // Local modification of alpha; beta stays identical.
  writeFileSync(path.join(alphaPath, 'assets', 'data.txt'), 'modified\n');

  // Non-interactive without --force: differs is a conflict, beta is removable.
  let plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha', 'beta'] });
  assert.deepEqual(
    plan.items.map((item) => [item.skill, item.action, item.conflictCode ?? null]),
    [
      ['alpha', 'conflict', 'E_CONFLICT'],
      ['beta', 'remove', null],
    ],
  );
  let report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(existsSync(alphaPath), true);
  assert.equal(existsSync(betaPath), false);

  // --force deletes the differing copy.
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'remove');
  assert.equal(plan.items[0].overwrite, true);
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 0);
  assert.equal(existsSync(alphaPath), false);

  // Interactive without --force marks differs for an extra confirmation instead of a conflict.
  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['alpha'] }), { snapshot, env });
  writeFileSync(path.join(alphaPath, 'assets', 'data.txt'), 'modified again\n');
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], interactive: true });
  assert.equal(plan.items[0].action, 'remove');
  assert.equal(plan.items[0].requiresExtraConfirm, true);
  assert.equal(plan.items[0].contentModified, true);
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 0);

  // Foreign directory (directory name matches but SKILL.md name does not) is never deleted.
  writeSkillDir(alphaPath, 'something-else');
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'conflict');
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(existsSync(alphaPath), true);
  assert.match(readFileSync(path.join(alphaPath, 'SKILL.md'), 'utf8'), /name: something-else/);
  rmSync(alphaPath, { recursive: true, force: true });

  // Invalid targets (symlink, plain file, missing SKILL.md) are never deleted even with --force.
  const realDir = path.join(sandbox.root, 'real-alpha');
  writeSkillDir(realDir, 'alpha');
  symlinkSync(realDir, alphaPath, IS_WINDOWS ? 'junction' : 'dir');
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].action, 'conflict');
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(lstatSync(alphaPath).isSymbolicLink(), true);
  rmSync(alphaPath, { recursive: true, force: true });

  writeFileSync(alphaPath, 'file');
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  rmSync(alphaPath);

  mkdirSync(alphaPath, { recursive: true });
  plan = buildUninstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  assert.equal(plan.items[0].conflictCode, 'E_INVALID_TARGET');
  assert.equal(report.results[0].action, 'conflict');
  rmSync(alphaPath, { recursive: true, force: true });
});

test('update only refreshes differing installed copies and leaves others untouched', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const alphaPath = projectSkillPath(sandbox.project, 'alpha');
  const betaPath = projectSkillPath(sandbox.project, 'beta');

  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['alpha', 'beta'] }), { snapshot, env });
  // Up-to-date: update plan is empty.
  assert.equal(buildUpdatePlan({ snapshot, env }).items.length, 0);

  // Modify alpha, remove beta's SKILL.md (invalid), add a foreign beta? beta is invalid so skipped.
  writeFileSync(path.join(alphaPath, 'assets', 'data.txt'), 'outdated\n');
  rmSync(path.join(betaPath, 'SKILL.md'));
  const plan = buildUpdatePlan({ snapshot, env });
  assert.equal(plan.items.length, 1);
  assert.equal(plan.items[0].skill, 'alpha');
  assert.equal(plan.items[0].action, 'update');
  const report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 0);
  assert.equal(report.results[0].action, 'updated');
  assert.equal(readFileSync(path.join(alphaPath, 'assets', 'data.txt'), 'utf8'), 'alpha data\n');
  // Missing/invalid targets are not recreated by update.
  assert.equal(existsSync(path.join(betaPath, 'SKILL.md')), false);

  // Update does not delete skills that are no longer present in the snapshot.
  const extraPath = projectSkillPath(sandbox.project, 'removed-upstream');
  writeSkillDir(extraPath, 'removed-upstream');
  assert.equal(buildUpdatePlan({ snapshot, env }).items.length, 0);
  assert.equal(existsSync(extraPath), true);
});

test('install writes .agents always and .claude only when claude is selected; global uses HOME', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const project = projectEnv(sandbox);

  // Default (no agents): only .agents/skills.
  let plan = buildInstallPlan({ snapshot, env: project, skillNames: ['alpha'] });
  assert.deepEqual(plan.locations, ['agents']);
  let report = await executePlan(plan, { snapshot, env: project });
  assert.equal(report.exitCode, 0);
  assert.deepEqual(listDir(path.join(sandbox.project, '.agents', 'skills')), ['alpha']);
  assert.equal(existsSync(path.join(sandbox.project, '.claude')), false);

  // claude selected: .agents + .claude.
  plan = buildInstallPlan({ snapshot, env: project, skillNames: ['beta'], agentIds: ['claude'] });
  assert.deepEqual(plan.locations, ['agents', 'claude']);
  report = await executePlan(plan, { snapshot, env: project });
  assert.equal(report.exitCode, 0);
  assert.equal(report.results.length, 2);
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'agents')), true);
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'claude')), true);
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'cursor')), false);

  // Global scope uses HOME, including XDG_CONFIG_HOME for opencode.
  const global = globalEnv(sandbox);
  plan = buildInstallPlan({ snapshot, env: global, skillNames: ['alpha'] });
  assert.deepEqual(plan.locations, ['agents']);
  const globalReport = await executePlan(plan, { snapshot, env: global });
  assert.equal(globalReport.exitCode, 0);
  assert.equal(resolveLocationDir('agents', global), path.join(sandbox.home, '.agents', 'skills'));
  assert.equal(existsSync(path.join(sandbox.home, '.agents', 'skills', 'alpha', 'SKILL.md')), true);
  assert.equal(existsSync(path.join(sandbox.project, '.agents', 'skills', 'alpha', 'SKILL.md')), true);

  // Explicit location kinds for uninstall cover historical directories (for example a
  // copy an older version placed in .cursor/skills; current installs only write .agents).
  const cursorPath = projectSkillPath(sandbox.project, 'beta', 'cursor');
  cpSync(projectSkillPath(sandbox.project, 'beta', 'agents'), cursorPath, { recursive: true });
  const uninstallPlan = buildUninstallPlan({
    snapshot,
    env: project,
    agentIds: ['cursor'],
    skillNames: ['beta'],
  });
  assert.deepEqual(uninstallPlan.locations, ['agents', 'cursor']);
  const uninstallReport = await executePlan(uninstallPlan, { snapshot, env: project });
  assert.equal(uninstallReport.exitCode, 0);
  assert.equal(existsSync(cursorPath), false);
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'agents')), false);
  // beta's .claude copy is outside the selected scope and stays untouched.
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'claude')), true);
});

test('list rows report every location and both snapshot order and status', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['alpha'] }), { snapshot, env });
  writeFileSync(path.join(projectSkillPath(sandbox.project, 'alpha'), 'assets', 'data.txt'), 'changed\n');

  const rows = buildListRows(snapshot, env);
  assert.equal(rows.length, 15);
  const alphaAgents = rows.find((row) => row.skill === 'alpha' && row.locationKind === 'agents');
  assert.equal(alphaAgents.status, 'differs');
  assert.equal(alphaAgents.agent, 'universal');
  assert.equal(alphaAgents.displayPath, '.agents/skills/alpha');
  assert.equal(alphaAgents.dirDisplay, '.agents/skills');
  const betaAgents = rows.find((row) => row.skill === 'beta' && row.locationKind === 'agents');
  assert.equal(betaAgents.status, 'missing');
  const alphaClaude = rows.find((row) => row.skill === 'alpha' && row.locationKind === 'claude');
  assert.equal(alphaClaude.status, 'missing');

  // Global display paths use ~/...
  const globalRows = buildListRows(snapshot, globalEnv(sandbox), ['agents']);
  assert.ok(globalRows.every((row) => row.displayPath.startsWith('~/.agents/skills/')));
});

test('precheck blocks writes when a target changes between planning and execution', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'] });
  // Simulate a concurrent change after the plan was built: the target appears with local content.
  writeSkillDir(projectSkillPath(sandbox.project, 'alpha'), 'alpha');
  const report = await executePlan(plan, { snapshot, env });
  assert.equal(report.exitCode, 3);
  assert.equal(report.results[0].action, 'conflict');
  assert.equal(report.errors[0].code, 'E_CONFLICT');
});

test('single-item failures are isolated and produce exit code 1', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  let calls = 0;
  const plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha', 'beta'] });
  const report = await executePlan(plan, {
    snapshot,
    env,
    hooks: {
      beforeItem() {
        calls += 1;
        if (calls === 1) {
          const error = new Error('injected disk failure');
          error.code = 'ENOSPC';
          throw error;
        }
      },
    },
  });
  assert.equal(report.exitCode, 1);
  assert.equal(report.results[0].skill, 'alpha');
  assert.equal(report.results[0].action, 'failed');
  assert.equal(report.results[0].error.code, 'ENOSPC');
  assert.equal(report.results[1].skill, 'beta');
  assert.equal(report.results[1].action, 'installed');
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'alpha')), false);
  assert.equal(existsSync(projectSkillPath(sandbox.project, 'beta', 'agents')), true);
  assert.deepEqual(listDir(path.dirname(projectSkillPath(sandbox.project, 'beta', 'agents'))).filter((n) => n.startsWith('.')), []);
});

test('rename retries transient errors up to 3 times and never retries ENOSPC/EROFS', async () => {
  assert.deepEqual(DEFAULT_RETRY_DELAYS_MS, [50, 100, 200]);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'EBUSY' })), true);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'EPERM' })), true);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'EACCES' })), true);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'ENOSPC' })), false);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'EROFS' })), false);
  assert.equal(isTransientFsError(Object.assign(new Error('x'), { code: 'EIO' })), false);

  // Succeeds on the third attempt (2 retries, 3 attempts total).
  let attempts = 0;
  await renameWithRetry('a', 'b', {
    retryDelaysMs: [0, 0, 0],
    async rename() {
      attempts += 1;
      if (attempts < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    },
  });
  assert.equal(attempts, 3);

  // Fails after 1 initial try + 3 retries = 4 attempts.
  attempts = 0;
  const busy = Object.assign(new Error('still busy'), { code: 'EPERM' });
  await assert.rejects(
    renameWithRetry('a', 'b', {
      retryDelaysMs: [0, 0, 0],
      async rename() {
        attempts += 1;
        throw busy;
      },
    }),
    (error) => error === busy && error.skAttempts === 3,
  );
  assert.equal(attempts, 4);

  // ENOSPC fails immediately without retrying.
  attempts = 0;
  const full = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  await assert.rejects(
    renameWithRetry('a', 'b', {
      retryDelaysMs: [0, 0, 0],
      async rename() {
        attempts += 1;
        throw full;
      },
    }),
    (error) => error === full,
  );
  assert.equal(attempts, 1);

  // EROFS fails immediately too.
  attempts = 0;
  const ro = Object.assign(new Error('read-only fs'), { code: 'EROFS' });
  await assert.rejects(
    renameWithRetry('a', 'b', {
      retryDelaysMs: [0, 0, 0],
      async rename() {
        attempts += 1;
        throw ro;
      },
    }),
    (error) => error === ro,
  );
  assert.equal(attempts, 1);
});

test('backup rollback restores the original target when the final install rename fails', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const target = projectSkillPath(sandbox.project, 'alpha');

  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['alpha'] }), { snapshot, env });
  writeFileSync(path.join(target, 'assets', 'data.txt'), 'precious local change\n');

  let renameCalls = 0;
  const plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'], force: true });
  const report = await executePlan(plan, {
    snapshot,
    env,
    retryDelaysMs: [],
    async rename(from, to) {
      renameCalls += 1;
      if (renameCalls === 2) {
        // Second rename is tempDir -> target; fail it after the original was moved to backup.
        throw Object.assign(new Error('injected rename failure'), { code: 'EIO' });
      }
      return fsRename(from, to);
    },
  });
  assert.equal(report.exitCode, 1);
  assert.equal(report.results[0].action, 'failed');
  assert.equal(report.results[0].error.code, 'EIO');
  // Original (modified) content is back in place; no temp or backup directories remain.
  assert.equal(readFileSync(path.join(target, 'assets', 'data.txt'), 'utf8'), 'precious local change\n');
  assert.deepEqual(
    listDir(path.dirname(target)).filter((name) => name.includes('.sk-tmp-') || name.includes('.sk-bak-')),
    [],
  );
});

test('backup cleanup failure after uninstall commits reports a warning without rolling back', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const target = projectSkillPath(sandbox.project, 'beta');
  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['beta'] }), { snapshot, env });

  const plan = buildUninstallPlan({ snapshot, env, skillNames: ['beta'] });
  const report = await executePlan(plan, {
    snapshot,
    env,
    async removeTreeImpl() {
      throw Object.assign(new Error('injected remove failure'), { code: 'EIO' });
    },
  });
  assert.equal(report.exitCode, 0);
  assert.equal(report.results[0].action, 'removed');
  assert.match(report.results[0].warning, /uninstall is complete/i);
  assert.match(report.results[0].warning, /injected remove failure/);
  assert.equal(existsSync(target), false);
  const leftovers = listDir(path.dirname(target)).filter((name) => name.includes('.sk-bak-'));
  assert.equal(leftovers.length, 1);
  assert.equal(readFileSync(path.join(path.dirname(target), leftovers[0], 'SKILL.md'), 'utf8').includes('name: beta'), true);

  const text = formatReportText(report);
  assert.match(text, new RegExp(`warning: .*${leftovers[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const json = buildReportJson(report);
  assert.equal(json.results[0].action, 'removed');
  assert.equal(json.results[0].warning, report.results[0].warning);
  assert.deepEqual(json.errors, []);
});

test('partial backup cleanup failure never restores a partial target during uninstall', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const target = projectSkillPath(sandbox.project, 'beta');
  await executePlan(buildInstallPlan({ snapshot, env, skillNames: ['beta'] }), { snapshot, env });

  const plan = buildUninstallPlan({ snapshot, env, skillNames: ['beta'] });
  const report = await executePlan(plan, {
    snapshot,
    env,
    async removeTreeImpl(backup) {
      // Simulate cleanup that deleted part of the backup before failing.
      rmSync(path.join(backup, 'SKILL.md'));
      throw Object.assign(new Error('injected partial remove failure'), { code: 'EIO' });
    },
  });

  assert.equal(report.exitCode, 0);
  assert.equal(report.results[0].action, 'removed');
  assert.match(report.results[0].warning, /possibly partial/i);
  assert.equal(existsSync(target), false, 'must not restore the partially deleted backup to the target');
  const leftovers = listDir(path.dirname(target)).filter((name) => name.includes('.sk-bak-'));
  assert.equal(leftovers.length, 1);
  assert.equal(existsSync(path.join(path.dirname(target), leftovers[0], 'SKILL.md')), false);
});

test('interrupt cleanup removes temp directories and restores registered backups', (t) => {
  const root = tempDir(t, 'sk-interrupt-');
  const target = path.join(root, 'skill');
  const backup = path.join(root, '.skill.sk-bak-test');
  const temp = path.join(root, '.skill.sk-tmp-test');
  writeSkillDir(target, 'alpha');
  writeSkillDir(temp, 'alpha');
  renameSync(target, backup);
  registerBackup(target, backup);
  registerTempDir(temp);

  cleanupOnInterruptSync();
  assert.equal(existsSync(temp), false);
  assert.equal(existsSync(backup), false);
  assert.equal(existsSync(path.join(target, 'SKILL.md')), true);
});

test('aborting during a copy throws, removes the temp dir and leaves no target', async (t) => {
  const sandbox = createSandbox(t);
  const { snapshot } = makeFixture(t);
  const env = projectEnv(sandbox);
  const target = projectSkillPath(sandbox.project, 'alpha');
  const plan = buildInstallPlan({ snapshot, env, skillNames: ['alpha'] });
  resetInterruptState();
  try {
    await assert.rejects(
      executePlan(plan, {
        snapshot,
        env,
        hooks: {
          beforeCopyFile() {
            markInterrupted('SIGINT');
          },
        },
      }),
      (error) => error && (error.code === 'E_INTERRUPTED' || error.name === 'InterruptedError'),
    );
    assert.equal(isInterrupted(), true);
    assert.equal(existsSync(target), false);
    assert.deepEqual(listDir(path.dirname(target)).filter((name) => name.includes('.sk-tmp-')), []);
    // The parent .agents/skills directory may exist, but no half-installed skill remains.
    assert.deepEqual(listDir(path.dirname(target)), []);
  } finally {
    resetInterruptState();
  }
});

test('errors map to the documented exit codes with the right precedence', () => {
  const info = (code) => ({ code, message: 'x', skill: null, path: null });
  assert.equal(exitCodeForErrors([]), 0);
  assert.equal(exitCodeForErrors([info('E_CONFLICT')]), 3);
  assert.equal(exitCodeForErrors([info('E_INVALID_TARGET'), info('E_CONFLICT')]), 3);
  assert.equal(exitCodeForErrors([info('E_IO')]), 1);
  assert.equal(exitCodeForErrors([info('E_CONFLICT'), info('E_IO')]), 1);
  assert.equal(exitCodeForErrors([info('E_USAGE')]), 2);
  assert.equal(exitCodeForErrors([info('E_USAGE'), info('E_IO')]), 2);
  assert.equal(exitCodeForErrors([info('E_INTERRUPTED')]), 130);
});

test('self-update detection covers npx, npm/pnpm/yarn/bun global, local and unknown installs', () => {
  const base = { argv: ['node', '/usr/local/bin/sk'], env: {}, platform: 'linux', cwd: '/work' };

  const npx = detectSelfUpdate({ ...base, env: { npm_command: 'exec' } });
  assert.equal(npx.kind, 'npx');
  assert.equal(npx.supported, false);
  assert.equal(npx.command, 'npx @koco-co/skills@latest');
  assert.equal(detectSelfUpdate({ ...base, env: { npm_execpath: '/home/u/.npm/_npx/abc/node_modules/.bin/npm' } }).kind, 'npx');
  assert.equal(detectSelfUpdate({ ...base, argv: ['node', '/home/u/.npm/_npx/abc/node_modules/.bin/sk'] }).kind, 'npx');

  const npmGlobal = detectSelfUpdate({ ...base, moduleDir: '/usr/local/lib/node_modules/@koco-co/skills/dist' });
  assert.equal(npmGlobal.kind, 'global');
  assert.equal(npmGlobal.manager, 'npm');
  assert.equal(npmGlobal.supported, true);
  assert.equal(npmGlobal.command, 'npm install -g @koco-co/skills@latest');
  assert.deepEqual(npmGlobal.args, ['install', '-g', '@koco-co/skills@latest']);

  const pnpmGlobal = detectSelfUpdate({ ...base, moduleDir: '/home/u/.local/share/pnpm/global/5/node_modules/@koco-co/skills/dist' });
  assert.equal(pnpmGlobal.kind, 'global');
  assert.equal(pnpmGlobal.manager, 'pnpm');
  assert.equal(pnpmGlobal.command, 'pnpm add -g @koco-co/skills@latest');

  const yarnGlobal = detectSelfUpdate({ ...base, moduleDir: '/usr/local/share/.config/yarn/global/node_modules/@koco-co/skills/dist' });
  assert.equal(yarnGlobal.kind, 'global');
  assert.equal(yarnGlobal.manager, 'yarn');
  assert.equal(yarnGlobal.command, 'yarn global add @koco-co/skills@latest');

  const bunGlobal = detectSelfUpdate({ ...base, moduleDir: '/home/u/.bun/install/global/node_modules/@koco-co/skills/dist' });
  assert.equal(bunGlobal.kind, 'global');
  assert.equal(bunGlobal.manager, 'bun');
  assert.equal(bunGlobal.command, 'bun add -g @koco-co/skills@latest');

  const local = detectSelfUpdate({
    ...base,
    moduleDir: '/work/project/node_modules/@koco-co/skills/dist',
    env: { npm_config_user_agent: 'pnpm/9.0.0 npm/? node/v22' },
  });
  assert.equal(local.kind, 'local');
  assert.equal(local.manager, 'pnpm');
  assert.equal(local.supported, true);
  assert.equal(local.command, 'pnpm add @koco-co/skills@latest');

  const unknown = detectSelfUpdate({ ...base, moduleDir: '/work/skills/cli/dist' });
  assert.equal(unknown.kind, 'unknown');
  assert.equal(unknown.supported, false);
  assert.equal(unknown.command, 'npm install -g @koco-co/skills@latest');

  const dryReport = buildSelfReport(npmGlobal, { dryRun: true, execute: false });
  assert.equal(dryReport.executed, false);
  assert.match(dryReport.message, /Would run: npm install -g/);
  const executed = buildSelfReport(npmGlobal, { dryRun: false, execute: true, exitCode: 0 });
  assert.equal(executed.executed, true);
  assert.equal(executed.exitCode, 0);
  assert.match(executed.message, /Executed/);
  const failed = buildSelfReport(npmGlobal, { dryRun: false, execute: true, exitCode: 1 });
  assert.equal(failed.executed, true);
  assert.equal(failed.exitCode, 1);
  assert.match(failed.message, /Upgrade command failed/);
  const failedText = formatSelfText(npmGlobal, failed);
  assert.match(failedText, /CLI Self-Update/);
  assert.match(failedText, /failed \(exit 1\)/);
  assert.ok(!failedText.includes('Skipped upgrade'));
  const unsupported = buildSelfReport(npx, { dryRun: false, execute: false });
  assert.equal(unsupported.executed, false);
  assert.match(unsupported.message, /npx @koco-co\/skills@latest/);
});

test('argument parser validates flags, commands and --self conflicts', () => {
  let { options, error } = parseArgs(['install', 'claude', '--yes', '--skill', 'alpha', '-g', '--json', '--force', '--dry-run']);
  assert.equal(error, undefined);
  assert.equal(options.command, 'install');
  assert.deepEqual(options.agents, ['claude']);
  assert.deepEqual(options.skillNames, ['alpha']);
  assert.equal(options.global, true);
  assert.equal(options.json, true);
  assert.equal(options.yes, true);
  assert.equal(options.force, true);
  assert.equal(options.dryRun, true);

  assert.equal(parseArgs(['update', '--self', '--yes']).error, undefined);
  assert.equal(parseArgs(['update', '--self', '--dry-run']).error, undefined);
  assert.equal(parseArgs(['version', '--json']).error, undefined);
  assert.equal(parseArgs(['version', '--json', '--no-color']).error, undefined);
  assert.equal(parseArgs(['help', 'install', '--json', '--no-color']).error, undefined);
  assert.equal(parseArgs(['help', '--help', '--json']).error, undefined);
  assert.equal(parseArgs(['list', '-g', '--installed']).error, undefined);
  assert.equal(parseArgs(['help', 'install']).error, undefined);

  for (const argv of [
    ['frobnicate'],
    ['install', '--unknown'],
    ['install', '--skill'],
    ['update', '--self', 'claude'],
    ['update', '--self', '--skill', 'alpha'],
    ['update', '--self', '-g'],
    ['install', '--self'],
    ['list', '--yes'],
    ['list', '--installed', '--dry-run'],
    ['help', 'install', 'list'],
    ['version', 'extra'],
    ['help', 'install', '--force'],
    ['help', '--yes'],
    ['help', '--dry-run'],
    ['help', '--global'],
    ['help', '--installed'],
    ['help', '--group', 'plan'],
    ['help', '--skill', 'alpha'],
    ['help', '--self'],
    ['version', '--force'],
    ['version', '--yes'],
    ['version', '--dry-run'],
    ['version', '--global'],
    ['version', '--installed'],
    ['version', '--group', 'plan'],
    ['version', '--skill', 'alpha'],
    ['version', '--self'],
  ]) {
    const result = parseArgs(argv);
    assert.ok(result.error, `expected parse error for ${argv.join(' ')}`);
    assert.equal(result.error.exitCode, 2, `usage exit code for ${argv.join(' ')}`);
  }
});
