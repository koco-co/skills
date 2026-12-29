import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildAssets } from '../../scripts/lib/assets.mjs';
import { scanLocalSkills } from '../../scripts/lib/structure.mjs';

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

function writeSkill(root, group, name) {
  const dir = path.join(root, 'skills', group, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} fixture\n---\n`);
}

function createRepo(t, { placeholder = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agent-skills-boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '-q']);
  git(root, ['config', 'user.email', 'test@example.com']);
  git(root, ['config', 'user.name', 'Test']);
  writeSkill(root, 'develop', 'alpha');
  writeSkill(root, 'private', 'local-only');
  const tracked = ['skills/develop/alpha/SKILL.md'];
  if (placeholder) {
    writeFileSync(path.join(root, 'skills', 'private', '.gitkeep'), '');
    tracked.push('skills/private/.gitkeep');
  }
  git(root, ['add', '--', ...tracked]);
  git(root, ['commit', '-q', '-m', 'fixture']);
  return root;
}

test('local scan keeps private skills while snapshots exclude them and the placeholder', async (t) => {
  const root = createRepo(t);
  const scan = await scanLocalSkills(root);
  assert.deepEqual(scan.errors, []);
  assert.ok(scan.skills.some((skill) => skill.name === 'local-only'));

  const assets = await buildAssets(root);
  assert.deepEqual(assets.manifest.skills.map((skill) => skill.name), ['alpha']);
  assert.deepEqual([...assets.files.keys()], ['skills/develop/alpha/SKILL.md']);
});

test('snapshot generation rejects tracked private skills and a missing tracked placeholder', async (t) => {
  const leaked = createRepo(t);
  git(leaked, ['add', '-f', '--', 'skills/private/local-only/SKILL.md']);
  git(leaked, ['commit', '-q', '-m', 'leak private skill']);
  await assert.rejects(() => buildAssets(leaked), /仅允许 Git 跟踪占位文件 \.gitkeep/);

  const missing = createRepo(t, { placeholder: false });
  await assert.rejects(() => buildAssets(missing), /缺少 Git 跟踪的占位文件：\.gitkeep/);
});
