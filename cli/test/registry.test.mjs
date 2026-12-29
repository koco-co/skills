import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AGENTS,
  AGENT_DISPLAY_ORDER,
  AGENT_MAP,
  ALL_LOCATION_KINDS,
  agentScopedLocationKinds,
  displayPath,
  installLocationKinds,
  isAgentDetected,
  locateSkill,
  resolveAgentDir,
  resolveLocationDir,
  sharedDirWarnings,
  stripLastSegment,
} from '../dist/agents.js';
import { IS_WINDOWS, createSandbox } from './helpers/cli.mjs';

test('agent registry exposes the documented fields for every agent', () => {
  assert.deepEqual(
    AGENTS.map((agent) => agent.id),
    ['universal', 'codex', 'cursor', 'gemini', 'opencode', 'claude'],
  );
  for (const agent of AGENTS) {
    assert.equal(typeof agent.id, 'string');
    assert.equal(typeof agent.label, 'string');
    assert.ok(agent.label.length > 0);
    assert.equal(typeof agent.projectDir, 'string');
    assert.equal(typeof agent.globalDir, 'string');
    assert.equal(typeof agent.readsAgentsDir, 'boolean');
    assert.ok(Array.isArray(agent.detectDirs) && agent.detectDirs.length > 0);
    assert.equal(AGENT_MAP.get(agent.id), agent);
  }
  assert.deepEqual([...AGENT_DISPLAY_ORDER].sort(), [...AGENTS.map((a) => a.id)].sort());

  assert.equal(AGENT_MAP.get('universal').readsAgentsDir, true);
  for (const id of ['codex', 'cursor', 'gemini', 'opencode']) {
    assert.equal(AGENT_MAP.get(id).readsAgentsDir, true, `${id} reads .agents/skills`);
  }
  assert.equal(AGENT_MAP.get('claude').readsAgentsDir, false);
});

test('project and global directories resolve from the registry for every agent', () => {
  const cwd = '/work/project';
  const home = '/home/tester';
  const xdg = '/xdg-config';
  const projectEnv = { scope: 'project', cwd, home, xdgConfigHome: xdg };
  const globalEnv = { scope: 'global', cwd, home, xdgConfigHome: xdg };
  // 生产代码按当前平台拼接路径；POSIX 形态的根目录在 Windows 上会得到 `\` 分隔符。
  const p = (...parts) => path.join(cwd, ...parts);
  const h = (...parts) => path.join(home, ...parts);
  const x = (...parts) => path.join(xdg, ...parts);

  const expectedProject = {
    universal: p('.agents', 'skills'),
    codex: p('.agents', 'skills'),
    cursor: p('.cursor', 'skills'),
    gemini: p('.gemini', 'skills'),
    opencode: p('.opencode', 'skills'),
    claude: p('.claude', 'skills'),
  };
  const expectedGlobal = {
    universal: h('.agents', 'skills'),
    codex: h('.agents', 'skills'),
    cursor: h('.cursor', 'skills'),
    gemini: h('.gemini', 'skills'),
    opencode: x('opencode', 'skills'),
    claude: h('.claude', 'skills'),
  };
  for (const [id, expected] of Object.entries(expectedProject)) {
    assert.equal(resolveAgentDir(id, projectEnv), expected, `${id} project`);
  }
  for (const [id, expected] of Object.entries(expectedGlobal)) {
    assert.equal(resolveAgentDir(id, globalEnv), expected, `${id} global`);
  }

  // Location kinds map to the owning agent's registry entry.
  assert.equal(resolveLocationDir('agents', projectEnv), p('.agents', 'skills'));
  assert.equal(resolveLocationDir('claude', projectEnv), p('.claude', 'skills'));
  assert.equal(resolveLocationDir('cursor', projectEnv), p('.cursor', 'skills'));
  assert.equal(resolveLocationDir('gemini', projectEnv), p('.gemini', 'skills'));
  assert.equal(resolveLocationDir('opencode', projectEnv), p('.opencode', 'skills'));
  assert.equal(locateSkill('claude', 'alpha', projectEnv), p('.claude', 'skills', 'alpha'));
});

test('OpenCode global directory honours XDG_CONFIG_HOME and falls back to ~/.config', () => {
  const cwd = '/work/project';
  const home = '/home/tester';
  const join = (...parts) => path.join(...parts);

  assert.equal(
    resolveAgentDir('opencode', { scope: 'global', cwd, home, xdgConfigHome: '/custom/xdg' }),
    join('/custom/xdg', 'opencode', 'skills'),
  );
  assert.equal(
    resolveAgentDir('opencode', { scope: 'global', cwd, home, env: { XDG_CONFIG_HOME: '/env/xdg' } }),
    join('/env/xdg', 'opencode', 'skills'),
  );
  // Explicit xdgConfigHome wins over the environment variable.
  assert.equal(
    resolveAgentDir('opencode', {
      scope: 'global',
      cwd,
      home,
      xdgConfigHome: '/explicit/xdg',
      env: { XDG_CONFIG_HOME: '/env/xdg' },
    }),
    join('/explicit/xdg', 'opencode', 'skills'),
  );
  // Unset or relative XDG_CONFIG_HOME falls back to ~/.config.
  assert.equal(
    resolveAgentDir('opencode', { scope: 'global', cwd, home, env: {} }),
    join(home, '.config', 'opencode', 'skills'),
  );
  assert.equal(
    resolveAgentDir('opencode', { scope: 'global', cwd, home, xdgConfigHome: 'relative/xdg' }),
    join(home, '.config', 'opencode', 'skills'),
  );
  // Project scope never uses XDG.
  assert.equal(
    resolveAgentDir('opencode', { scope: 'project', cwd, home, xdgConfigHome: '/custom/xdg' }),
    join(cwd, '.opencode', 'skills'),
  );
});

test('Windows separators are handled with path.win32 (project, global, XDG, display)', () => {
  const cwd = 'C:\\work\\project';
  const home = 'C:\\Users\\tester';
  const xdg = 'D:\\xdg-config';
  const projectEnv = { scope: 'project', cwd, home, xdgConfigHome: xdg, pathApi: path.win32 };
  const globalEnv = { scope: 'global', cwd, home, xdgConfigHome: xdg, pathApi: path.win32 };

  assert.equal(resolveAgentDir('universal', projectEnv), 'C:\\work\\project\\.agents\\skills');
  assert.equal(resolveAgentDir('codex', projectEnv), 'C:\\work\\project\\.agents\\skills');
  assert.equal(resolveAgentDir('cursor', projectEnv), 'C:\\work\\project\\.cursor\\skills');
  assert.equal(resolveAgentDir('gemini', projectEnv), 'C:\\work\\project\\.gemini\\skills');
  assert.equal(resolveAgentDir('opencode', projectEnv), 'C:\\work\\project\\.opencode\\skills');
  assert.equal(resolveAgentDir('claude', projectEnv), 'C:\\work\\project\\.claude\\skills');

  assert.equal(resolveAgentDir('universal', globalEnv), 'C:\\Users\\tester\\.agents\\skills');
  assert.equal(resolveAgentDir('claude', globalEnv), 'C:\\Users\\tester\\.claude\\skills');
  assert.equal(resolveAgentDir('cursor', globalEnv), 'C:\\Users\\tester\\.cursor\\skills');
  assert.equal(resolveAgentDir('opencode', globalEnv), 'D:\\xdg-config\\opencode\\skills');

  // XDG fallback on Windows.
  assert.equal(
    resolveAgentDir('opencode', { scope: 'global', cwd, home, env: {}, pathApi: path.win32 }),
    'C:\\Users\\tester\\.config\\opencode\\skills',
  );

  assert.equal(
    locateSkill('claude', 'alpha', projectEnv),
    'C:\\work\\project\\.claude\\skills\\alpha',
  );

  // Display paths always use forward slashes, independent of the OS separator.
  assert.equal(displayPath('C:\\work\\project\\.agents\\skills\\alpha', projectEnv), '.agents/skills/alpha');
  assert.equal(displayPath('C:\\Users\\tester\\.claude\\skills\\alpha', globalEnv), '~/.claude/skills/alpha');
  assert.equal(displayPath('D:\\elsewhere\\skills\\alpha', globalEnv), 'D:/elsewhere/skills/alpha');

  assert.equal(stripLastSegment('.agents/skills/alpha'), '.agents/skills');
  assert.equal(stripLastSegment('.claude\\skills\\alpha'), '.claude/skills');
  assert.equal(stripLastSegment('~/.claude/skills/alpha'), '~/.claude/skills');
});

test('install and agent-scoped location kinds follow the compatibility rules', () => {
  assert.deepEqual(ALL_LOCATION_KINDS, ['agents', 'claude', 'cursor', 'gemini', 'opencode']);

  assert.deepEqual(installLocationKinds([]), ['agents']);
  assert.deepEqual(installLocationKinds(['universal']), ['agents']);
  assert.deepEqual(installLocationKinds(['codex', 'cursor', 'gemini', 'opencode']), ['agents']);
  assert.deepEqual(installLocationKinds(['claude']), ['agents', 'claude']);
  assert.deepEqual(installLocationKinds(['claude', 'cursor']), ['agents', 'claude']);

  assert.deepEqual(agentScopedLocationKinds(null), ['agents', 'claude', 'cursor', 'gemini', 'opencode']);
  assert.deepEqual(agentScopedLocationKinds([]), ['agents', 'claude', 'cursor', 'gemini', 'opencode']);
  assert.deepEqual(agentScopedLocationKinds(['universal']), ['agents']);
  assert.deepEqual(agentScopedLocationKinds(['codex']), ['agents']);
  assert.deepEqual(agentScopedLocationKinds(['claude']), ['claude']);
  assert.deepEqual(agentScopedLocationKinds(['cursor']), ['agents', 'cursor']);
  assert.deepEqual(agentScopedLocationKinds(['gemini']), ['agents', 'gemini']);
  assert.deepEqual(agentScopedLocationKinds(['opencode']), ['agents', 'opencode']);
  assert.deepEqual(agentScopedLocationKinds(['claude', 'cursor']), ['agents', 'claude', 'cursor']);
});

test('shared-directory warnings are emitted only for explicit compatible agents', () => {
  assert.deepEqual(sharedDirWarnings(null), []);
  assert.deepEqual(sharedDirWarnings([]), []);
  assert.deepEqual(sharedDirWarnings(['universal']), []);
  assert.deepEqual(sharedDirWarnings(['claude']), []);
  const warnings = sharedDirWarnings(['codex', 'cursor']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /codex/);
  assert.match(warnings[0], /cursor/);
  assert.match(warnings[0], /\.agents\/skills/);
  assert.match(warnings[0], /\.cursor\/skills/);
});

test('agent detection looks at project-level marker directories', (t) => {
  const sandbox = createSandbox(t);
  const env = { scope: 'project', cwd: sandbox.project, home: sandbox.home };

  assert.equal(isAgentDetected('claude', env), false);
  mkdirSync(path.join(sandbox.project, '.claude'));
  assert.equal(isAgentDetected('claude', env), true);
  assert.equal(isAgentDetected('universal', env), false);

  mkdirSync(path.join(sandbox.project, '.cursor'));
  assert.equal(isAgentDetected('cursor', env), true);
  assert.equal(isAgentDetected('opencode', env), false);

  // Global detection uses the scope root (HOME) and the registry dirs.
  const globalEnv = { scope: 'global', cwd: sandbox.project, home: sandbox.home, xdgConfigHome: sandbox.xdg };
  mkdirSync(path.join(sandbox.home, '.agents', 'skills'), { recursive: true });
  assert.equal(isAgentDetected('universal', globalEnv), true);
  mkdirSync(path.join(sandbox.xdg, 'opencode', 'skills'), { recursive: true });
  assert.equal(isAgentDetected('opencode', globalEnv), true);
  assert.equal(isAgentDetected('gemini', globalEnv), false);
});

test('Windows path resolution is also exercised on the host platform', () => {
  // Guards against accidental POSIX-only string handling in the registry.
  const env = {
    scope: 'project',
    cwd: process.cwd(),
    home: process.env.HOME ?? process.env.USERPROFILE ?? '/home/x',
  };
  const resolved = resolveLocationDir('agents', env);
  assert.ok(path.isAbsolute(resolved));
  assert.ok(resolved.endsWith(path.join('.agents', 'skills')));
  if (IS_WINDOWS) {
    assert.ok(resolved.includes('\\'));
  }
});
