import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { loadArchive, parseArchive } from '../../scripts/lib/archive.mjs';
import {
  extractSkillDirectory,
  listBundleSkillNames,
  planSync,
  syncSources,
} from '../../scripts/lib/sync.mjs';
import { tempDir } from './helpers/cli.mjs';

const VALID_SHA_A = '1111111111111111111111111111111111111111';
const VALID_SHA_B = '2222222222222222222222222222222222222222';

function writeTarString(buf, offset, length, value) {
  buf.fill(0, offset, offset + length);
  const encoded = Buffer.from(value, 'utf8');
  encoded.copy(buf, offset, 0, Math.min(encoded.length, length));
}

function writeTarOctal(buf, offset, length, value) {
  buf.fill(0, offset, offset + length);
  const text = value.toString(8).padStart(length - 1, '0');
  buf.write(text, offset, 'ascii');
}

function buildTarHeader(name, size, { type = '0', mode = 0o644, prefix = '', badChecksum = false } = {}) {
  const header = Buffer.alloc(512);
  writeTarString(header, 0, 100, name);
  writeTarOctal(header, 100, 8, mode);
  writeTarOctal(header, 108, 8, 0);
  writeTarOctal(header, 116, 8, 0);
  writeTarOctal(header, 124, 12, size);
  writeTarOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = type.charCodeAt(0);
  writeTarString(header, 257, 6, 'ustar\0');
  writeTarString(header, 263, 2, '00');
  if (prefix) writeTarString(header, 345, 155, prefix);

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  if (badChecksum) checksum += 1;
  writeTarOctal(header, 148, 8, checksum);
  return header;
}

function padTarBlock(data) {
  const rem = data.length % 512;
  if (rem === 0) return data;
  return Buffer.concat([data, Buffer.alloc(512 - rem)]);
}

function buildPaxRecord(key, value) {
  const body = `${key}=${value}\n`;
  let len = Buffer.byteLength(body, 'utf8') + 2;
  while (true) {
    const candidate = `${len} ${body}`;
    const byteLen = Buffer.byteLength(candidate, 'utf8');
    if (byteLen === len) return Buffer.from(candidate, 'utf8');
    len = byteLen;
  }
}

function buildTarGz(entries) {
  const chunks = [];
  for (const entry of entries) {
    if (entry.kind === 'pax') {
      const payload = Buffer.isBuffer(entry.raw)
        ? entry.raw
        : Buffer.concat(Object.entries(entry.records).map(([k, v]) => buildPaxRecord(k, v)));
      chunks.push(buildTarHeader('PaxHeader', payload.length, { type: 'x' }));
      chunks.push(padTarBlock(payload));
      continue;
    }
    if (entry.kind === 'global') {
      const payload = buildPaxRecord('comment', entry.comment ?? 'global');
      chunks.push(buildTarHeader('pax_global_header', payload.length, { type: 'g' }));
      chunks.push(padTarBlock(payload));
      continue;
    }
    if (entry.kind === 'longname') {
      const payload = Buffer.from(`${entry.name}\0`, 'utf8');
      chunks.push(buildTarHeader('././@LongLink', payload.length, { type: 'L' }));
      chunks.push(padTarBlock(payload));
      continue;
    }
    const data = entry.data === undefined ? Buffer.alloc(0) : Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    chunks.push(
      buildTarHeader(entry.name, data.length, {
        type: entry.type ?? '0',
        mode: entry.mode ?? 0o644,
        prefix: entry.prefix ?? '',
        badChecksum: entry.badChecksum ?? false,
      }),
    );
    if (data.length > 0) chunks.push(padTarBlock(data));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks));
}

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = original;
  });
}

function writeLocalSkill(root, group, name, content, extraFiles = {}) {
  const dir = path.join(root, 'skills', group, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
  for (const [rel, body] of Object.entries(extraFiles)) {
    const target = path.join(dir, ...rel.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
}

test('parseArchive handles files, mode normalization, PAX, GNU long names and global headers', () => {
  const longPath = `repo-root/bundle/long-skill/${'nested/'.repeat(16)}guide.md`;
  const archive = parseArchive(
    buildTarGz([
      { kind: 'global', comment: 'commit-hash' },
      { name: 'repo-root/alpha/SKILL.md', data: '---\nname: alpha\ndescription: A\n---\n', mode: 0o600 },
      { name: 'repo-root/alpha/run.sh', data: '#!/bin/sh\necho hi\n', mode: 0o751 },
      { name: 'repo-root/alpha/dir', type: '5' },
      { name: 'repo-root/alpha/link', type: '2' },
      { kind: 'pax', records: { path: longPath } },
      { name: 'ignored-short-name', data: 'pax content' },
      { kind: 'longname', name: 'repo-root/gnu-long/very/deep/path/file.txt' },
      { name: 'ignored-gnu-name', data: 'gnu content' },
      { name: 'short.txt', prefix: 'repo-root/prefixed', data: 'prefixed content' },
    ]),
  );

  assert.equal(archive.root, 'repo-root');
  assert.equal(archive.entries.get('repo-root/alpha/SKILL.md')?.mode, 0o644);
  assert.equal(archive.entries.get('repo-root/alpha/run.sh')?.mode, 0o755);
  assert.equal(archive.entries.get('repo-root/alpha/dir')?.type, 'directory');
  assert.equal(archive.entries.get('repo-root/alpha/link')?.type, 'unsupported');
  assert.equal(archive.entries.get(longPath)?.data.toString('utf8'), 'pax content');
  assert.equal(archive.entries.get('repo-root/gnu-long/very/deep/path/file.txt')?.data.toString('utf8'), 'gnu content');
  assert.equal(archive.entries.get('repo-root/prefixed/short.txt')?.data.toString('utf8'), 'prefixed content');
});

test('parseArchive rejects corrupt archives, unsafe paths, bad PAX headers and multiple roots', () => {
  assert.throws(() => parseArchive(Buffer.from('not gzip')), /解压 GitHub 归档失败/);
  assert.throws(
    () => parseArchive(buildTarGz([{ name: 'root/a', data: 'x', badChecksum: true }])),
    /tar 头校验失败/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([{ name: '../escape/file', data: 'x' }])),
    /不安全的路径/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([{ name: '/abs/file', data: 'x' }])),
    /不安全的路径/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([{ name: 'root\\back\\file', data: 'x' }])),
    /不安全的路径/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([{ kind: 'pax', raw: Buffer.from('bad pax') }])),
    /PAX 扩展头/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([{ name: 'root-a/file', data: '1' }, { name: 'root-b/file', data: '2' }])),
    /无法识别 GitHub 归档根目录/,
  );
  assert.throws(
    () => parseArchive(buildTarGz([])),
    /无法识别 GitHub 归档根目录/,
  );
  const truncated = gzipSync(buildTarHeader('root/file', 1024));
  assert.throws(() => parseArchive(truncated), /归档数据不完整/);
});

test('loadArchive fetches locked archive URLs and surfaces HTTP errors after retries', async (t) => {
  const calls = [];
  const tgz = buildTarGz([{ name: 'repo-sha/s/SKILL.md', data: 'ok' }]);
  mockFetch(t, async (url) => {
    calls.push(String(url));
    if (calls.length === 1) return new Response('boom', { status: 502, statusText: 'Bad Gateway' });
    return new Response(tgz, { status: 200 });
  });

  const archive = await loadArchive('owner/repo', VALID_SHA_A, { retryDelayMs: 0 });
  assert.equal(archive.root, 'repo-sha');
  assert.deepEqual(calls, [
    `https://codeload.github.com/owner/repo/tar.gz/${VALID_SHA_A}`,
    `https://codeload.github.com/owner/repo/tar.gz/${VALID_SHA_A}`,
  ]);

  mockFetch(t, async () => new Response('missing', { status: 404, statusText: 'Not Found' }));
  await assert.rejects(
    () => loadArchive('owner/repo', VALID_SHA_B, { retryDelayMs: 0 }),
    /已重试 3 次.*404/,
  );
});

test('listBundleSkillNames scans valid sorted skills, skips metadata/helpers and rejects invalid entries', () => {
  const archive = parseArchive(
    buildTarGz([
      { name: 'repo-root/pkg/zeta/SKILL.md', data: '---\nname: zeta\ndescription: Z\n---\n' },
      { name: 'repo-root/pkg/alpha/SKILL.md', data: '---\nname: alpha\ndescription: A\n---\n' },
      { name: 'repo-root/pkg/shared-lib/helper.js', data: 'export const x = 1;' },
      { name: 'repo-root/pkg/.DS_Store', data: 'meta' },
      { name: 'repo-root/pkg/__MACOSX/junk', data: 'meta' },
    ]),
  );
  assert.deepEqual(listBundleSkillNames(archive, 'pkg', 'pkg'), ['alpha', 'zeta']);

  const invalidName = parseArchive(
    buildTarGz([{ name: 'repo-root/pkg/Bad_Name/SKILL.md', data: 'x' }]),
  );
  assert.throws(() => listBundleSkillNames(invalidName, 'pkg', 'pkg'), /skill 名不合法/);

  const emptyBundle = parseArchive(
    buildTarGz([{ name: 'repo-root/pkg/only-file.txt', data: 'x' }]),
  );
  assert.throws(() => listBundleSkillNames(emptyBundle, 'pkg', 'pkg'), /未找到任何含 SKILL.md/);

  const badLink = parseArchive(
    buildTarGz([{ name: 'repo-root/pkg/link', type: '2' }]),
  );
  assert.throws(() => listBundleSkillNames(badLink, 'pkg', 'pkg'), /不支持的文件类型/);
});

test('extractSkillDirectory rewrites name preserving CRLF, ignores metadata and rejects bad inputs', () => {
  const archive = parseArchive(
    buildTarGz([
      {
        name: 'repo-root/s/SKILL.md',
        data: '---\r\nname: upstream-name\r\ndescription: Demo skill\r\n---\r\n# Body\r\n',
      },
      { name: 'repo-root/s/bin/tool.sh', data: '#!/bin/sh\n', mode: 0o755 },
      { name: 'repo-root/s/.DS_Store', data: 'ignore' },
      { name: 'repo-root/s/cache.pyc', data: 'ignore' },
    ]),
  );
  const files = extractSkillDirectory(archive, 's', 'local-name');
  assert.deepEqual([...files.keys()].sort(), ['SKILL.md', 'bin/tool.sh']);
  assert.equal(
    files.get('SKILL.md').data.toString('utf8'),
    '---\r\nname: local-name\r\ndescription: Demo skill\r\n---\r\n# Body\r\n',
  );
  assert.equal(files.get('bin/tool.sh').mode, 0o755);

  const missingSkill = parseArchive(buildTarGz([{ name: 'repo-root/s/README.md', data: 'hi' }]));
  assert.throws(() => extractSkillDirectory(missingSkill, 's', 'local-name'), /缺少 SKILL.md/);

  const badUtf8 = parseArchive(buildTarGz([{ name: 'repo-root/s/SKILL.md', data: Buffer.from([0xff, 0xfe]) }]));
  assert.throws(() => extractSkillDirectory(badUtf8, 's', 'local-name'), /不是合法的 UTF-8/);

  const badType = parseArchive(
    buildTarGz([
      { name: 'repo-root/s/SKILL.md', data: '---\nname: a\ndescription: b\n---\n' },
      { name: 'repo-root/s/sym', type: '2' },
    ]),
  );
  assert.throws(() => extractSkillDirectory(badType, 's', 'local-name'), /不支持的文件类型/);
});

test('planSync and syncSources handle add, update, unchanged, bundle removal and --check offline', async (t) => {
  const root = tempDir(t, 'sync-offline-');
  const unchangedText = '---\nname: keep-me\ndescription: unchanged\n---\n';
  const oldUpdatedText = '---\nname: single-a\ndescription: old\n---\n';
  const newUpdatedText = '---\nname: single-a\ndescription: new\n---\n';
  const addedText = '---\nname: bundle-new\ndescription: new from bundle\n---\n';
  const removedText = '---\nname: bundle-old\ndescription: removed upstream\n---\n';
  const localOnlyText = '---\nname: local-only\ndescription: local\n---\n';

  writeLocalSkill(root, 'develop', 'single-a', oldUpdatedText);
  writeLocalSkill(root, 'develop', 'local-only', localOnlyText);
  writeLocalSkill(root, 'my-bundle', 'keep-me', unchangedText);
  writeLocalSkill(root, 'my-bundle', 'bundle-old', removedText);

  writeFileSync(
    path.join(root, 'sources.json'),
    JSON.stringify(
      {
        'single-a': {
          repo: 'owner/single',
          ref: VALID_SHA_A,
          path: 'skills/single-a',
          group: 'develop',
        },
        'my-bundle': {
          repo: 'owner/bundle',
          ref: VALID_SHA_B,
          path: 'packages',
        },
      },
      null,
      2,
    ),
    'utf8',
  );

  const singleArchive = buildTarGz([
    { name: 'single-sha/skills/single-a/SKILL.md', data: '---\nname: orig\ndescription: new\n---\n' },
  ]);
  const bundleArchive = buildTarGz([
    { name: 'bundle-sha/packages/keep-me/SKILL.md', data: unchangedText },
    { name: 'bundle-sha/packages/bundle-new/SKILL.md', data: addedText },
  ]);

  mockFetch(t, async (url) => {
    const s = String(url);
    if (s.includes('owner/single')) return new Response(singleArchive, { status: 200 });
    if (s.includes('owner/bundle')) return new Response(bundleArchive, { status: 200 });
    return new Response('not found', { status: 404 });
  });

  const plan = await planSync(root, [
    {
      key: 'single-a',
      kind: 'single',
      repo: 'owner/single',
      ref: VALID_SHA_A,
      path: 'skills/single-a',
      group: 'develop',
      target: 'skills/develop/single-a',
    },
    {
      key: 'my-bundle',
      kind: 'bundle',
      repo: 'owner/bundle',
      ref: VALID_SHA_B,
      path: 'packages',
      group: 'my-bundle',
      target: 'skills/my-bundle',
    },
  ]);

  const byTarget = new Map(plan.statuses.map((item) => [item.plan.target, item.status]));
  assert.equal(byTarget.get('skills/develop/single-a'), 'updated');
  assert.equal(byTarget.get('skills/my-bundle/keep-me'), 'unchanged');
  assert.equal(byTarget.get('skills/my-bundle/bundle-new'), 'added');
  assert.deepEqual(plan.removed, [{ target: 'skills/my-bundle/bundle-old', skillName: 'bundle-old' }]);

  await assert.rejects(() => syncSources(root, { check: true }), /生成文件已过期/);
  assert.equal(readFileSync(path.join(root, 'skills/develop/single-a/SKILL.md'), 'utf8'), oldUpdatedText);
  assert.equal(existsSync(path.join(root, 'skills/my-bundle/bundle-old')), true);

  await syncSources(root, { check: false });
  assert.equal(readFileSync(path.join(root, 'skills/develop/single-a/SKILL.md'), 'utf8'), newUpdatedText);
  assert.equal(readFileSync(path.join(root, 'skills/my-bundle/bundle-new/SKILL.md'), 'utf8'), addedText);
  assert.equal(readFileSync(path.join(root, 'skills/my-bundle/keep-me/SKILL.md'), 'utf8'), unchangedText);
  assert.equal(readFileSync(path.join(root, 'skills/develop/local-only/SKILL.md'), 'utf8'), localOnlyText);
  assert.equal(existsSync(path.join(root, 'skills/my-bundle/bundle-old')), false);

  await syncSources(root, { check: true });
});

test('planSync rejects skill name collisions between local and upstream skills', async (t) => {
  const root = tempDir(t, 'sync-collision-');
  writeLocalSkill(root, 'docs', 'shared-name', '---\nname: shared-name\ndescription: local\n---\n');

  const archive = buildTarGz([
    { name: 'repo-sha/s/SKILL.md', data: '---\nname: shared-name\ndescription: upstream\n---\n' },
  ]);
  mockFetch(t, async () => new Response(archive, { status: 200 }));

  await assert.rejects(
    () =>
      planSync(root, [
        {
          key: 'shared-name',
          kind: 'single',
          repo: 'owner/repo',
          ref: VALID_SHA_A,
          path: 's',
          group: 'develop',
          target: 'skills/develop/shared-name',
        },
      ]),
    /Skill 名重复：shared-name/,
  );
});
