import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT, tempDir } from './helpers/cli.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'sync-skills.mjs');
const SKILL_NAME = 'repo-health-check';

function runInstall(home, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      NO_COLOR: '1',
    },
  });
}

function backupDirs(home) {
  const root = path.join(home, '.agents', 'skill-backups');
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root)
    .filter((name) => name.startsWith(`${SKILL_NAME}-`))
    .filter((name) => statSync(path.join(root, name)).isDirectory())
    .map((name) => path.join(root, name));
}

test('sync-skills --install protects modified local skills and leaves unrelated skills untouched', (t) => {
  const home = tempDir(t, 'sync-install-home-');
  const external = path.join(home, '.agents', 'skills', 'unrelated-external');
  mkdirSync(external, { recursive: true });
  writeFileSync(path.join(external, 'SKILL.md'), 'external content');

  const first = runInstall(home, ['--install']);
  assert.equal(first.status, 0, first.stderr);
  const installed = path.join(home, '.agents', 'skills', SKILL_NAME);
  const sourceFile = path.join(REPO_ROOT, 'skills', 'develop', SKILL_NAME, 'SKILL.md');
  assert.equal(readFileSync(path.join(installed, 'SKILL.md'), 'utf8'), readFileSync(sourceFile, 'utf8'));
  assert.equal(readFileSync(path.join(external, 'SKILL.md'), 'utf8'), 'external content');

  const again = runInstall(home, ['--install']);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /已是最新/);
  assert.deepEqual(backupDirs(home), []);

  writeFileSync(path.join(installed, 'SKILL.md'), 'local edit\n');
  const refused = runInstall(home, ['--install']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /内容与仓库源不同/);
  assert.match(refused.stderr, /--force/);
  assert.equal(readFileSync(path.join(installed, 'SKILL.md'), 'utf8'), 'local edit\n');
  assert.equal(readFileSync(path.join(external, 'SKILL.md'), 'utf8'), 'external content');
  assert.deepEqual(backupDirs(home), []);

  const invalid = runInstall(home, ['--force']);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--force 仅能与 --install/);
});

test('sync-skills --install --force replaces with a recoverable backup and stays idempotent', (t) => {
  const home = tempDir(t, 'sync-install-force-home-');
  const external = path.join(home, '.agents', 'skills', 'unrelated-external');
  mkdirSync(external, { recursive: true });
  writeFileSync(path.join(external, 'SKILL.md'), 'external content');

  const first = runInstall(home, ['--install']);
  assert.equal(first.status, 0, first.stderr);
  const installed = path.join(home, '.agents', 'skills', SKILL_NAME);
  writeFileSync(path.join(installed, 'SKILL.md'), 'local edit before force\n');
  writeFileSync(path.join(installed, 'extra.txt'), 'local only file\n');

  const forced = runInstall(home, ['--install', '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /已覆盖/);
  const sourceFile = path.join(REPO_ROOT, 'skills', 'develop', SKILL_NAME, 'SKILL.md');
  assert.equal(readFileSync(path.join(installed, 'SKILL.md'), 'utf8'), readFileSync(sourceFile, 'utf8'));
  assert.equal(existsSync(path.join(installed, 'extra.txt')), false);
  assert.equal(readFileSync(path.join(external, 'SKILL.md'), 'utf8'), 'external content');

  const backups = backupDirs(home);
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(path.join(backups[0], 'SKILL.md'), 'utf8'), 'local edit before force\n');
  assert.equal(readFileSync(path.join(backups[0], 'extra.txt'), 'utf8'), 'local only file\n');

  const repeated = runInstall(home, ['--install', '--force']);
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /已是最新/);
  assert.deepEqual(backupDirs(home), backups);
});
