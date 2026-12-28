import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractSkillNameFromContent,
  parseFrontmatter,
  parseSkillName,
} from '../dist/frontmatter.js';

test('parses name and description from standard frontmatter', () => {
  const fm = parseFrontmatter('---\nname: alpha\ndescription: Alpha fixture skill\n---\n\n# Alpha\n');
  assert.ok(fm);
  assert.equal(fm.name, 'alpha');
  assert.equal(fm.description, 'Alpha fixture skill');
  assert.deepEqual(fm.attributes, { name: 'alpha', description: 'Alpha fixture skill' });
  assert.equal(parseSkillName('---\nname: alpha\ndescription: x\n---\nbody'), 'alpha');
  assert.equal(extractSkillNameFromContent('---\nname: beta\n---\n'), 'beta');
});

test('handles CRLF, BOM, trailing whitespace and closing dots', () => {
  const crlf = '\uFEFF---\r\nname: "crlf-skill"\r\ndescription: \'It\'\'s quoted\'\r\n---\r\nBody\r\n';
  const fm = parseFrontmatter(crlf);
  assert.ok(fm);
  assert.equal(fm.name, 'crlf-skill');
  assert.equal(fm.description, "It's quoted");

  const dotted = parseFrontmatter('---\nname: dotted\n...\nbody');
  assert.equal(dotted?.name, 'dotted');

  const trailing = parseFrontmatter('---  \nname: trailing\t\n---\t\n');
  assert.equal(trailing?.name, 'trailing');
});

test('supports quoted strings, block scalars, inline lists and block lists', () => {
  const fm = parseFrontmatter(
    [
      '---',
      'name: rich',
      'description: |',
      '  line one',
      '  line two',
      'summary: >',
      '  folded',
      '  text',
      'tags: [one, "two, with comma", \'three\']',
      'allowed-tools:',
      '  - Bash',
      '  - Read',
      'metadata:',
      '  author: ignored',
      '  version: 2',
      '# a comment',
      'empty:',
      '---',
      'body',
    ].join('\n'),
  );
  assert.ok(fm);
  assert.equal(fm.name, 'rich');
  assert.equal(fm.description, 'line one\nline two');
  assert.equal(fm.attributes.summary, 'folded text');
  assert.deepEqual(fm.attributes.tags, ['one', 'two, with comma', 'three']);
  assert.deepEqual(fm.attributes['allowed-tools'], ['Bash', 'Read']);
  // Nested keys are ignored instead of polluting top-level attributes.
  assert.equal(fm.attributes.metadata, undefined);
  assert.equal(fm.attributes.author, undefined);
  assert.equal(fm.attributes.empty, undefined);
});

test('returns null for missing or unterminated frontmatter and missing names', () => {
  assert.equal(parseFrontmatter('# just markdown\n'), null);
  assert.equal(parseFrontmatter('---\nname: unterminated\n'), null);
  assert.equal(parseFrontmatter(''), null);
  assert.equal(parseSkillName('---\ndescription: no name\n---\n'), null);
  assert.equal(parseSkillName('---\nname: "   "\n---\n'), null);
  assert.equal(parseSkillName('no frontmatter'), null);
  // A name containing a colon is preserved after the first colon.
  assert.equal(parseSkillName('---\nname: weird:name\n---\n'), 'weird:name');
});

test('descriptions that are not scalars do not crash and are not exposed', () => {
  const fm = parseFrontmatter('---\nname: list-desc\ndescription:\n  - a\n  - b\n---\n');
  assert.ok(fm);
  assert.equal(fm.name, 'list-desc');
  assert.equal(fm.description, undefined);
  assert.deepEqual(fm.attributes.description, ['a', 'b']);
});
