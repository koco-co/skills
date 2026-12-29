import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from './helpers/cli.mjs';

const WORKFLOWS = path.join(REPO_ROOT, '.github', 'workflows');

function readWorkflow(name) {
  return readFileSync(path.join(WORKFLOWS, name), 'utf8');
}

test('skill validation workflow is read-only and never publishes unreviewed content', () => {
  assert.throws(() => readWorkflow('sync-skills.yml'), { code: 'ENOENT' });
  const validate = readWorkflow('validate-skills.yml');
  assert.match(validate, /permissions:\s*\n\s*contents:\s*read/);
  assert.doesNotMatch(validate, /contents:\s*write/);
  assert.doesNotMatch(validate, /\bgit\s+push\b/);
  assert.doesNotMatch(validate, /publish-flat\.yml|workflow_call:|\bschedule:/);
  assert.match(validate, /node scripts\/sync-skills\.mjs --check/);

  const publish = readWorkflow('publish-flat.yml');
  assert.doesNotMatch(publish, /workflow_call:/);
});
