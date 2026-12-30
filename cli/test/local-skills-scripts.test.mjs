import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT, tempDir } from './helpers/cli.mjs';

const PYTHON = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0;
const EBOOK_SCRIPT = path.join(REPO_ROOT, 'skills', 'docs', 'kaf-ebook', 'scripts', 'ebook.py');
const CONVERT_SCRIPT = path.join(REPO_ROOT, 'skills', 'docs', 'markitdown', 'scripts', 'convert.py');

test('kaf-ebook ebook.py handles inspect, backup, invalid fixes JSON and missing rootfile', (t) => {
  if (!PYTHON) {
    t.skip('python3 is required');
    return;
  }
  const dir = tempDir(t, 'sk-ebook-test-');
  const txt = path.join(dir, '《测试书》 作者：测试者.txt');
  writeFileSync(
    txt,
    '第一章 开始\n' + '内容。'.repeat(120) + '\n第三章 结尾\n' + '尾声。'.repeat(120) + '\n',
    'utf8',
  );

  const inspect = spawnSync('python3', [EBOOK_SCRIPT, 'inspect', txt], { encoding: 'utf8' });
  assert.equal(inspect.status, 0, inspect.stderr);
  const report = JSON.parse(inspect.stdout);
  assert.equal(report['书名'], '测试书');
  assert.equal(report['作者'], '测试者');
  assert.equal(report['章节数'], 2);
  assert.equal(report['章号断档'].length, 1);

  const backup = spawnSync('python3', [EBOOK_SCRIPT, 'backup', txt], {
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
  });
  assert.equal(backup.status, 0, backup.stderr);
  const backupPath = backup.stdout.trim();
  assert.ok(realpathSync(backupPath).startsWith(realpathSync(dir)), `backup should honor TMPDIR: ${backupPath}`);
  assert.equal(readFileSync(backupPath, 'utf8'), readFileSync(txt, 'utf8'));

  const badEpub = path.join(dir, 'bad.epub');
  const badFixes = path.join(dir, 'bad-fixes.json');
  writeFileSync(badFixes, '{not valid json', 'utf8');
  const makeZip = spawnSync(
    'python3',
    [
      '-c',
      `import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w') as zf:
    zf.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
    zf.writestr('META-INF/container.xml', '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"></container>')
`,
      badEpub,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(makeZip.status, 0, makeZip.stderr);

  const polishBadFixes = spawnSync('python3', [EBOOK_SCRIPT, 'polish', badEpub, '--fixes', badFixes], {
    encoding: 'utf8',
  });
  assert.notEqual(polishBadFixes.status, 0);
  assert.match(polishBadFixes.stderr, /无法读取修正文件/);

  const badFixItem = path.join(dir, 'bad-fix-item.json');
  writeFileSync(badFixItem, JSON.stringify([{ find: 'foo' }]), 'utf8');
  const polishBadItem = spawnSync('python3', [EBOOK_SCRIPT, 'polish', badEpub, '--fixes', badFixItem], {
    encoding: 'utf8',
  });
  assert.notEqual(polishBadItem.status, 0);
  assert.match(polishBadItem.stderr, /格式无效/);

  const polishMissingRoot = spawnSync('python3', [EBOOK_SCRIPT, 'polish', badEpub], {
    encoding: 'utf8',
  });
  assert.notEqual(polishMissingRoot.status, 0);
  assert.match(polishMissingRoot.stderr, /rootfile/);
});

test('markitdown convert.py skips hidden/lock files and prints friendly hint when dependency is missing', (t) => {
  if (!PYTHON) {
    t.skip('python3 is required');
    return;
  }
  const dir = tempDir(t, 'sk-markitdown-test-');
  mkdirSync(path.join(dir, 'empty'), { recursive: true });
  writeFileSync(path.join(dir, 'empty', '.hidden.pdf'), 'x');
  writeFileSync(path.join(dir, 'empty', '~$lock.docx'), 'x');

  const noFiles = spawnSync('python3', [CONVERT_SCRIPT, path.join(dir, 'empty')], { encoding: 'utf8' });
  assert.equal(noFiles.status, 1);
  assert.match(noFiles.stderr, /没有找到可转换的文件/);

  const realPdf = path.join(dir, 'sample.pdf');
  writeFileSync(realPdf, '%PDF-1.4\n', 'utf8');
  const blocked = spawnSync(
    'python3',
    [
      '-c',
      `import runpy, sys
sys.modules['markitdown'] = None
sys.argv = [sys.argv[1], sys.argv[2]]
try:
    runpy.run_path(sys.argv[0], run_name='__main__')
except SystemExit as e:
    raise SystemExit(e.code)
`,
      CONVERT_SCRIPT,
      realPdf,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /缺少 markitdown 依赖/);
});

const BASH = process.platform !== 'win32' && spawnSync('bash', ['--version'], { encoding: 'utf8' }).status === 0;
const ENSURE_GH_SCRIPT = path.join(REPO_ROOT, 'skills', 'develop', 'git-dev-workflow', 'scripts', 'ensure_gh.sh');
const PREPARE_MEDIA_SCRIPT = path.join(REPO_ROOT, 'skills', 'develop', 'git-dev-workflow', 'scripts', 'prepare_media.sh');

test('git-dev-workflow ensure_gh.sh validates gh version thresholds and DRY_RUN behavior', (t) => {
  if (!BASH) {
    t.skip('POSIX bash is required');
    return;
  }
  const dir = tempDir(t, 'sk-ensure-gh-test-');
  const fakeBinOk = path.join(dir, 'bin-ok');
  const fakeBinOld = path.join(dir, 'bin-old');
  mkdirSync(fakeBinOk, { recursive: true });
  mkdirSync(fakeBinOld, { recursive: true });
  writeFileSync(path.join(fakeBinOk, 'gh'), '#!/usr/bin/env bash\necho "gh version 2.99.0 (2026-01-01)"\n', { mode: 0o755 });
  writeFileSync(path.join(fakeBinOld, 'gh'), '#!/usr/bin/env bash\necho "gh version 2.50.0 (2025-01-01)"\n', { mode: 0o755 });

  const ok = spawnSync('bash', [ENSURE_GH_SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fakeBinOk}:${process.env.PATH ?? ''}`, DRY_RUN: '1' },
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /GH_VERSION=2\.99\.0/);
  assert.match(ok.stdout, /ATTACH_SUPPORTED=1/);

  const old = spawnSync('bash', [ENSURE_GH_SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${fakeBinOld}:${process.env.PATH ?? ''}`, DRY_RUN: '1' },
  });
  assert.equal(old.status, 1, old.stderr);
  assert.match(old.stdout, /GH_VERSION=2\.50\.0/);
  assert.match(old.stdout, /ATTACH_SUPPORTED=0/);
});

test('git-dev-workflow prepare_media.sh handles missing input, unsupported types and small image passthrough', (t) => {
  if (!BASH) {
    t.skip('POSIX bash is required');
    return;
  }
  const dir = tempDir(t, 'sk-prepare-media-test-');
  const missing = spawnSync('bash', [PREPARE_MEDIA_SCRIPT, path.join(dir, 'nope.png')], { encoding: 'utf8' });
  assert.equal(missing.status, 2);

  const unsupported = path.join(dir, 'notes.txt');
  writeFileSync(unsupported, 'hello', 'utf8');
  const badType = spawnSync('bash', [PREPARE_MEDIA_SCRIPT, unsupported], { encoding: 'utf8' });
  assert.equal(badType.status, 3);

  const smallPng = path.join(dir, 'tiny.png');
  writeFileSync(smallPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const passthrough = spawnSync('bash', [PREPARE_MEDIA_SCRIPT, smallPng], { encoding: 'utf8' });
  assert.equal(passthrough.status, 0, passthrough.stderr);
  assert.equal(realpathSync(passthrough.stdout.trim()), realpathSync(smallPng));
});
