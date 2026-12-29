import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseFrontmatter as parseScriptFrontmatter } from '../../scripts/lib/frontmatter.mjs';
import { isIgnoredMetadata as scriptIsIgnored, readTree } from '../../scripts/lib/tree.mjs';
import { parseFrontmatter as parseCliFrontmatter } from '../dist/frontmatter.js';
import { isIgnoredMetadata as cliIsIgnored, walkTreeSync } from '../dist/fs-tree.js';
import { REPO_ROOT, tempDir } from './helpers/cli.mjs';

const SCRIPT = path.join(REPO_ROOT, 'scripts', 'sync-skills.mjs');

test('sync-skills rejects removed --install, --sync and --force flags', () => {
  for (const args of [['--install'], ['--force'], ['--install', '--force'], ['--sync'], ['--sync', '--install']]) {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.equal(result.status, 2, `args=${args.join(' ')} stderr=${result.stderr}`);
    assert.match(result.stderr, /已移除/);
    assert.match(result.stderr, /sk install --global/);
  }
});

test('CLI and scripts share identical frontmatter parsing and tree metadata rules', async (t) => {
  const sample = '---\nname: shared-demo\ndescription: |\n  line 1\n  line 2\ncompatibility: macOS\n---\n# body\n';
  const cliFm = parseCliFrontmatter(sample);
  const scriptFm = parseScriptFrontmatter(sample);
  assert.ok(cliFm);
  assert.deepEqual(scriptFm, cliFm.attributes);
  assert.throws(() => parseScriptFrontmatter('# no frontmatter\n'), /缺少 YAML frontmatter/);

  for (const name of ['.DS_Store', 'Thumbs.db', 'desktop.ini', '__MACOSX', '__pycache__', 'a.pyc', 'b.pyo', 'SKILL.md']) {
    assert.equal(scriptIsIgnored(name), cliIsIgnored(name), `metadata rule mismatch for ${name}`);
  }

  const root = tempDir(t, 'shared-tree-');
  mkdirSync(path.join(root, 'sub'));
  writeFileSync(path.join(root, 'SKILL.md'), sample);
  writeFileSync(path.join(root, 'sub', 'a.pyc'), 'ignored');
  writeFileSync(path.join(root, '.DS_Store'), 'ignored');
  const walked = walkTreeSync(root).filter((entry) => entry.type === 'file').map((entry) => entry.rel);
  const read = [...(await readTree(root)).keys()];
  assert.deepEqual(read, walked);
  assert.deepEqual(read, ['SKILL.md']);

  if (process.platform !== 'win32') {
    symlinkSync(path.join(root, 'SKILL.md'), path.join(root, 'link.md'));
    await assert.rejects(() => readTree(root), /Unsupported entry in skill directory/);
  }
});
