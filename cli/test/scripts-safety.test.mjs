import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildFlatArtifact, checkFlatArtifact } from '../../scripts/lib/flat.mjs';
import { REPO_ROOT, tempDir } from './helpers/cli.mjs';

test('build-flat refuses an unknown non-empty output and supports explicit --force', async (t) => {
  const parent = tempDir(t, 'flat-unknown-');
  const out = path.join(parent, 'plugin');
  mkdirSync(out);
  writeFileSync(path.join(out, 'keep.txt'), 'keep me');

  await assert.rejects(
    () => buildFlatArtifact(REPO_ROOT, out),
    /拒绝覆盖已有路径.*非空且不是本工具生成的扁平插件产物/,
  );
  assert.equal(readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'keep me');
  assert.deepEqual(readdirSync(parent), ['plugin']);

  const script = path.join(REPO_ROOT, 'scripts', 'build-flat.mjs');
  const refused = spawnSync(process.execPath, [script, '--out', out], { encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /拒绝覆盖已有路径/);
  assert.equal(readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'keep me');

  const forced = spawnSync(process.execPath, [script, '--out', out, '--force'], {
    encoding: 'utf8',
  });
  assert.equal(forced.status, 0, forced.stderr);
  assert.equal(existsSync(path.join(out, 'keep.txt')), false);
  const checked = await checkFlatArtifact(REPO_ROOT, out);
  assert.equal(checked.ok, true, checked.errors.join('\n'));
  assert.deepEqual(readdirSync(parent), ['plugin']);
});

test('build-flat rebuilds a recognized old flat artifact without --force', async (t) => {
  const parent = tempDir(t, 'flat-rebuild-');
  const out = path.join(parent, 'plugin');
  await buildFlatArtifact(REPO_ROOT, out);
  const skillName = readdirSync(path.join(out, 'skills'))[0];
  writeFileSync(path.join(out, 'skills', skillName, 'SKILL.md'), 'stale content');
  const before = await checkFlatArtifact(REPO_ROOT, out);
  assert.equal(before.ok, false);

  const rebuilt = await buildFlatArtifact(REPO_ROOT, out);
  assert.ok(rebuilt.fileCount > 0);
  const after = await checkFlatArtifact(REPO_ROOT, out);
  assert.equal(after.ok, true, after.errors.join('\n'));
  assert.deepEqual(readdirSync(parent), ['plugin']);
});

test('build-flat preserves the original output and cleans staging when writing fails', async (t) => {
  const parent = tempDir(t, 'flat-failure-');
  const out = path.join(parent, 'plugin');
  mkdirSync(out);
  writeFileSync(path.join(out, 'keep.txt'), 'original');

  await assert.rejects(
    () =>
      buildFlatArtifact(REPO_ROOT, out, {
        force: true,
        writeTreeImpl: async (staging) => {
          writeFileSync(path.join(staging, 'partial.txt'), 'partial');
          throw new Error('simulated write failure');
        },
      }),
    /simulated write failure/,
  );

  assert.equal(readFileSync(path.join(out, 'keep.txt'), 'utf8'), 'original');
  assert.deepEqual(readdirSync(out), ['keep.txt']);
  assert.deepEqual(readdirSync(parent), ['plugin']);
});

test('build-flat cleans staging when a new output cannot be generated', async (t) => {
  const parent = tempDir(t, 'flat-failure-new-');
  const out = path.join(parent, 'plugin');

  await assert.rejects(
    () =>
      buildFlatArtifact(REPO_ROOT, out, {
        writeTreeImpl: async (staging) => {
          writeFileSync(path.join(staging, 'partial.txt'), 'partial');
          throw new Error('simulated new-output failure');
        },
      }),
    /simulated new-output failure/,
  );

  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(parent), []);
});
