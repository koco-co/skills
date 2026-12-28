// Shared helpers for CLI tests. Every test uses isolated temporary directories
// and a temporary HOME so the real user environment is never touched.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLI_PATH = path.resolve(HERE, '..', '..', 'dist', 'cli.js');
export const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
export const IS_WINDOWS = process.platform === 'win32';

/** Create a temp directory that is removed when the test finishes. */
export function tempDir(t, prefix = 'sk-test-') {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/**
 * Create an isolated project + HOME sandbox.
 * @returns {{root:string, project:string, home:string, xdg:string, env:Record<string,string|undefined>}}
 */
export function createSandbox(t, prefix = 'sk-cli-test-') {
  const root = tempDir(t, prefix);
  const project = path.join(root, 'project');
  const home = path.join(root, 'home');
  const xdg = path.join(home, '.config');
  mkdirSync(project, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { root, project, home, xdg, env: sandboxEnv({ root, home, xdg }) };
}

/** Build a clean environment for spawning the CLI against a temp HOME. */
export function sandboxEnv({ root, home, xdg, extra = {} }) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key === 'SK_DEBUG' ||
      key === 'NO_COLOR' ||
      key === 'FORCE_COLOR' ||
      key === 'CLICOLOR' ||
      key === 'CLICOLOR_FORCE' ||
      key.toLowerCase().startsWith('npm_config_') ||
      key === 'npm_execpath' ||
      key === 'npm_command'
    ) {
      delete env[key];
    }
  }
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: xdg,
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    TMPDIR: root,
    TEMP: root,
    TMP: root,
    ...extra,
  });
  return env;
}

/**
 * Spawn the built CLI in a non-TTY child process.
 * @param {string[]} args
 * @param {{cwd?:string, home?:string, env?:Record<string,string|undefined>, input?:string, timeout?:number}} options
 */
export function runCli(args, options = {}) {
  const env = { ...(options.env ?? process.env) };
  if (options.home) {
    env.HOME = options.home;
    env.USERPROFILE = options.home;
    env.XDG_CONFIG_HOME = env.XDG_CONFIG_HOME ?? path.join(options.home, '.config');
  }
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: options.cwd,
    env,
    input: options.input ?? '',
    encoding: 'utf8',
    timeout: options.timeout ?? 60_000,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return {
    args,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    signal: result.signal,
  };
}

/** Parse stdout as exactly one JSON object. */
export function parseJson(run, label = 'json') {
  const text = run.stdout.trim();
  if (text === '') {
    throw new Error(`${label}: stdout is empty (status=${run.status}, stderr=${run.stderr})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${label}: stdout is not a single JSON document: ${error.message}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}: top-level JSON value is not an object`);
  }
  return parsed;
}

function skill(name, options = {}) {
  const group = options.group ?? 'group-a';
  const description = options.description ?? `Test skill ${name}`;
  const platforms = options.platforms ?? [];
  const body = options.skillMd ?? `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nFixture skill for tests.\n`;
  const files = { 'SKILL.md': body, ...(options.files ?? {}) };
  return { name, group, description, platforms, files };
}

/**
 * Materialise a fixture snapshot in `assetsDir` using the same layout as the real built-in
 * snapshot: `<assetsDir>/snapshot.json` + `<assetsDir>/skills/<group>/<name>/...`.
 * @param {string} assetsDir
 * @param {Array<object>} skills
 */
export function createFixtureSnapshot(assetsDir, skills) {
  const root = path.resolve(assetsDir);
  mkdirSync(path.join(root, 'skills'), { recursive: true });
  const normalised = skills.map((entry) => skill(entry.name, entry));
  normalised.sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group.localeCompare(b.group)));
  const snapshot = {
    schemaVersion: 1,
    commit: 'f'.repeat(40),
    generatedAt: '2026-01-01T00:00:00.000Z',
    skills: normalised.map(({ name, group, description, platforms }) => ({
      name,
      group,
      description,
      platforms,
    })),
  };
  writeFileSync(path.join(root, 'snapshot.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
  for (const entry of normalised) {
    const dir = path.join(root, 'skills', entry.group, entry.name);
    mkdirSync(dir, { recursive: true });
    for (const [rel, spec] of Object.entries(entry.files)) {
      const target = path.join(dir, ...rel.split('/'));
      mkdirSync(path.dirname(target), { recursive: true });
      const content = typeof spec === 'string' ? spec : spec.content;
      writeFileSync(target, content);
      if (typeof spec === 'object' && spec.exec) chmodSync(target, 0o755);
    }
  }
  return root;
}

/** Default fixture set used by most tests. */
export function standardSkills() {
  return [
    {
      name: 'alpha',
      group: 'group-a',
      description: 'Alpha fixture skill',
      files: {
        'scripts/run.sh': { content: '#!/bin/sh\necho alpha\n', exec: true },
        'assets/data.txt': 'alpha data\n',
      },
    },
    { name: 'beta', group: 'group-a', description: 'Beta fixture skill' },
    {
      name: 'gamma',
      group: 'group-b',
      description: 'Gamma fixture skill',
      platforms: ['darwin'],
      files: { 'references/notes.md': 'gamma notes\n' },
    },
  ];
}

/** Create `<root>/.agents/skills/<name>` etc. from a plain map of files. */
export function writeSkillDir(dir, name, files = {}) {
  mkdirSync(dir, { recursive: true });
  const defaults = {
    'SKILL.md': `---\nname: ${name}\ndescription: Hand written ${name}\n---\n\n# ${name}\n`,
  };
  for (const [rel, content] of Object.entries({ ...defaults, ...files })) {
    const target = path.join(dir, ...rel.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/** Absolute paths of snapshot/install targets for the project scope. */
export function projectSkillPath(project, skillName, kind = 'agents') {
  const base = {
    agents: ['.agents', 'skills'],
    claude: ['.claude', 'skills'],
    cursor: ['.cursor', 'skills'],
    gemini: ['.gemini', 'skills'],
    opencode: ['.opencode', 'skills'],
  }[kind];
  return path.join(project, ...base, skillName);
}

/** Absolute paths of snapshot/install targets for the global scope. */
export function globalSkillPath(home, skillName, kind = 'agents', xdg = path.join(home, '.config')) {
  switch (kind) {
    case 'agents':
      return path.join(home, '.agents', 'skills', skillName);
    case 'claude':
      return path.join(home, '.claude', 'skills', skillName);
    case 'cursor':
      return path.join(home, '.cursor', 'skills', skillName);
    case 'gemini':
      return path.join(home, '.gemini', 'skills', skillName);
    case 'opencode':
      return path.join(xdg, 'opencode', 'skills', skillName);
    default:
      throw new Error(`unknown kind ${kind}`);
  }
}

export function readText(file) {
  return readFileSync(file, 'utf8');
}

export function exists(file) {
  return existsSync(file);
}

/** List entries of a directory (empty array when it does not exist). */
export function listDir(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort();
}
