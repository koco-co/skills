import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from './helpers/cli.mjs';

const WORKFLOWS = path.join(REPO_ROOT, '.github', 'workflows');

function readWorkflow(name) {
  return readFileSync(path.join(WORKFLOWS, name), 'utf8');
}

function actionUseLines(text) {
  return text.replace(/\r\n?/g, '\n').split('\n').filter((line) => /^\s*uses:/.test(line));
}

const PINNED_ACTIONS = new Map([
  ['actions/checkout', { sha: '3d3c42e5aac5ba805825da76410c181273ba90b1', version: 'v7.0.1' }],
  ['actions/setup-node', { sha: '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce', version: 'v7.2.0' }],
]);

test('skill validation workflow is read-only and never publishes unreviewed content', () => {
  assert.throws(() => readWorkflow('sync-skills.yml'), { code: 'ENOENT' });
  const validate = readWorkflow('validate-skills.yml');
  assert.match(validate, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(validate, /contents:\s*write/);
  assert.doesNotMatch(validate, /\bgit\s+push\b/);
  assert.doesNotMatch(validate, /publish-flat\.yml|workflow_call:|\bschedule:/);
  assert.match(validate, /node scripts\/sync-manifests\.mjs --check/);
  assert.match(validate, /node scripts\/sync-skills\.mjs --check/);

  const publish = readWorkflow('publish-flat.yml');
  assert.doesNotMatch(publish, /workflow_call:/);
});

test('workflow actions are pinned to reviewed full SHAs with readable version comments', () => {
  const names = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(names.length >= 3, `expected workflow files, got: ${names.join(', ')}`);

  for (const name of names) {
    const text = readWorkflow(name);
    const useLines = actionUseLines(text);
    const crlfText = text.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
    assert.ok(useLines.length > 0, `${name} should use at least one action`);
    assert.deepEqual(actionUseLines(crlfText), useLines, `${name}: CRLF checkouts must parse identically`);

    for (const line of useLines) {
      const match = line.match(/^\s*uses:\s*([^#\s]+)\s+#\s+(\S.*)$/);
      assert.ok(match, `${name}: action line needs a full SHA and version comment: ${line.trim()}`);
      const [action, ref] = match[1].split('@');
      assert.ok(action && ref, `${name}: invalid action reference: ${match[1]}`);
      const pin = PINNED_ACTIONS.get(action);
      assert.ok(pin, `${name}: unreviewed action ${action}`);
      assert.equal(ref, pin.sha, `${name}: ${action} must use reviewed commit SHA`);
      assert.equal(match[2], pin.version, `${name}: ${action} version comment should be ${pin.version}`);
    }
  }
});

test('publish workflow keeps dist publishing and never embeds credentials in the remote URL', () => {
  const publish = readWorkflow('publish-flat.yml');
  assert.match(publish, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.doesNotMatch(publish, /https?:\/\/[^"'\s]*@github\.com/);
  assert.doesNotMatch(publish, /https?:\/\/[^"'\s]*(?:token|secret|password)[^"'\s]*@/i);
  assert.match(
    publish,
    /http\.https:\/\/github\.com\/\.extraheader=AUTHORIZATION: basic/,
  );
  assert.match(publish, /git -c [\s\S]*?push --force/);
  assert.match(publish, /https:\/\/github\.com\/\$\{GITHUB_REPOSITORY\}\.git/);
  assert.match(publish, /HEAD:refs\/heads\/dist/);
});
