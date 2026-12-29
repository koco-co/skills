import assert from 'node:assert/strict';
import test from 'node:test';
import { PUBLIC_GROUPS, readSources, validateSources } from '../../scripts/lib/sources.mjs';
import { validateRepository } from '../../scripts/validate-repo.mjs';
import { REPO_ROOT } from './helpers/cli.mjs';

const VALID_SHA = '0123456789abcdef0123456789abcdef01234567';
const validSingle = { repo: 'owner/repo', ref: VALID_SHA, path: 'skills/foo', group: 'develop' };
const validBundle = { repo: 'owner/bundle', ref: 'fedcba9876543210fedcba9876543210fedcba98', path: 'packages/tools' };

test('validateSources accepts valid single-skill and bundle entries', () => {
  const { entries, errors } = validateSources({
    'my-skill': validSingle,
    'my-bundle': validBundle,
  });
  assert.deepEqual(errors, []);
  assert.equal(entries.length, 2);
  const single = entries.find((entry) => entry.key === 'my-skill');
  assert.equal(single.kind, 'single');
  assert.equal(single.group, 'develop');
  assert.equal(single.target, 'skills/develop/my-skill');
  const bundle = entries.find((entry) => entry.key === 'my-bundle');
  assert.equal(bundle.kind, 'bundle');
  assert.equal(bundle.group, 'my-bundle');
  assert.equal(bundle.target, 'skills/my-bundle');
});

test('validateSources reports structural errors', () => {
  assert.deepEqual(validateSources(null).errors, ['sources.json 必须是一个以名称为键的对象']);
  assert.deepEqual(validateSources([]).errors, ['sources.json 必须是一个以名称为键的对象']);
  const { entries, errors } = validateSources({
    bad: 'not-an-object',
    missingRepo: { ref: VALID_SHA, path: 'skills/x', group: 'plan' },
    missingRef: { repo: 'o/r', path: 'skills/x', group: 'plan' },
    missingPath: { repo: 'o/r', ref: VALID_SHA, group: 'plan' },
  });
  assert.equal(entries.length, 0);
  assert.ok(errors.length >= 4);
  assert.ok(errors.some((e) => e.includes('bad')));
  assert.ok(errors.some((e) => e.includes('missingRepo') && e.includes('repo')));
  assert.ok(errors.some((e) => e.includes('missingRef') && e.includes('ref')));
  assert.ok(errors.some((e) => e.includes('missingPath') && e.includes('相对目录路径')));
});

test('validateSources rejects unknown fields, bad repos, bad refs and escaping paths', () => {
  const cases = [
    [{ 'a-skill': { ...validSingle, files: ['x'] } }, '不支持的字段'],
    [{ 'a-skill': { ...validSingle, repo: 'not-a-repo' } }, 'owner/repo'],
    [{ 'a-skill': { ...validSingle, repo: 'owner/repo/extra' } }, 'owner/repo'],
    [{ 'a-skill': { ...validSingle, ref: 'main' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: 'v1.2.3' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: '0123456789abcdef0123456789abcdef0123456' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: VALID_SHA.toUpperCase() } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: '../main' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: '/main' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, ref: 'bad ref' } }, 'ref'],
    [{ 'a-skill': { ...validSingle, path: '../escape' } }, '相对目录路径'],
    [{ 'a-skill': { ...validSingle, path: '/abs/path' } }, '相对目录路径'],
    [{ 'a-skill': { ...validSingle, path: '' } }, '相对目录路径'],
  ];
  for (const [data, expected] of cases) {
    const { errors } = validateSources(data);
    assert.ok(errors.some((e) => e.includes(expected)), `expected error containing ${expected}, got: ${errors.join(' | ')}`);
  }
});

test('validateSources enforces skill/group naming rules and bundle/single separation', () => {
  // Single entries need a valid group name and a valid skill key.
  assert.ok(validateSources({ 'my-skill': { ...validSingle, group: 'Bad Group' } }).errors.length > 0);
  assert.ok(validateSources({ 'Bad_Name': validSingle }).errors.length > 0);
  // Bundles are keyed by a group-like key (no underscores), without a group field.
  assert.ok(validateSources({ 'Bad_Bundle': validBundle }).errors.length > 0);
  // A single-skill entry cannot use a bundle's group; only public groups are allowed.
  const mixed = validateSources({
    'my-bundle': validBundle,
    'inner-skill': { ...validSingle, group: 'my-bundle' },
  });
  assert.ok(mixed.errors.some((e) => e.includes('group 仅支持公开分组')));
});

test('validateSources only accepts public groups and reserves local and public names for bundles', () => {
  for (const group of PUBLIC_GROUPS) {
    assert.deepEqual(validateSources({ 'my-skill': { ...validSingle, group } }).errors, []);
  }
  for (const group of ['private', 'other']) {
    const { errors } = validateSources({ 'my-skill': { ...validSingle, group } });
    assert.ok(
      errors.some((error) => error.includes(`group 仅支持公开分组：${PUBLIC_GROUPS.join('、')}`)),
      `group ${group} should be rejected, got: ${errors.join(' | ')}`,
    );
    if (group === 'private') {
      assert.ok(errors.some((error) => error.includes('private 仅供本机使用')));
    }
  }
  for (const key of ['private', ...PUBLIC_GROUPS]) {
    const { errors } = validateSources({ [key]: validBundle });
    assert.ok(
      errors.some((error) => error.includes(`整包键名不得使用保留分组名：${key}`)),
      `bundle key ${key} should be rejected, got: ${errors.join(' | ')}`,
    );
  }
});

test('readSources reads the repository sources.json without errors', async () => {
  const { entries, errors } = await readSources(REPO_ROOT);
  assert.deepEqual(errors, []);
  assert.ok(entries.length >= 4);
  for (const entry of entries) {
    assert.ok(['single', 'bundle'].includes(entry.kind));
    assert.ok(entry.target.startsWith('skills/'));
    assert.match(entry.ref, /^[0-9a-f]{40}$/);
  }
  // The multi-skill bundle is represented as a bundle entry.
  const bundle = entries.find((entry) => entry.key === 'ui-ux-pro-max-skill');
  assert.ok(bundle, 'ui-ux-pro-max-skill bundle entry should exist');
  assert.equal(bundle.kind, 'bundle');
});

test('validateRepository finds no errors in this repository', async () => {
  const result = await validateRepository(REPO_ROOT);
  assert.deepEqual(result.errors, []);
});
