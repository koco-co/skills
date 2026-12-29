#!/usr/bin/env node
// CLI 打包冒烟：npm pack → 校验 tarball 清单 → 临时目录安装 tarball → 用 sk/skill/skills 别名验证版本、列表、安装、更新、卸载、冲突、dry-run、--json 与全局安装。
//
// 约定：
// - 所有 CLI 写入只发生在系统临时目录里的临时 HOME 与临时项目目录中，不触碰真实 $HOME。
// - 只执行仓库自己的 CLI 与 npm 打包/安装，不运行任何 Skill 内的脚本，不执行 npm publish。
// - 默认断言工作区在打包相关路径上干净，且快照 commit 与 HEAD 一致；提交前本地调试可设 SMOKE_ALLOW_DIRTY=1 跳过干净断言。
// - 用法：node scripts/smoke-cli.mjs [--keep]；失败时自动保留临时目录便于排查。

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const keepTmp = process.argv.includes("--keep") || process.env.KEEP_SMOKE_TMP === "1";
const allowDirty = process.env.SMOKE_ALLOW_DIRTY === "1";

let EXPECTED_SKILLS = new Map();
let EXPECTED_COUNT = 0;

function loadExpectedSkillsFromRepoSnapshot() {
  const snapshotPath = path.join(repoRoot, "cli", "assets", "snapshot.json");
  check(existsSync(snapshotPath), "仓库缺少 cli/assets/snapshot.json，请先运行：node scripts/sync-skills.mjs --assets");
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
  check(Array.isArray(snapshot.skills) && snapshot.skills.length > 0, "snapshot.json 的 skills 必须是非空数组");

  const expected = new Map();
  for (const skill of snapshot.skills) {
    check(
      skill && typeof skill.name === "string" && skill.name !== "" && typeof skill.group === "string" && skill.group !== "",
      `snapshot.json 中存在非法 skill 条目: ${JSON.stringify(skill)}`,
    );
    check(skill.group !== "private", `snapshot.json 不得包含 private 分组: ${skill.name}`);
    check(!expected.has(skill.name), `snapshot.json 中存在重复 skill: ${skill.name}`);
    expected.set(skill.name, skill.group);
  }

  // 与 Git 跟踪的 skills/ 目录交叉核对，防止快照漏收或夹带多余 Skill。
  const trackedResult = git(["ls-files", "-z", "--", "skills"]);
  check(trackedResult.status === 0, `git ls-files 失败: ${trackedResult.stderr}`);
  const trackedSkills = new Map();
  for (const entry of trackedResult.stdout.split("\0").filter(Boolean)) {
    if (entry === "skills/README.md" || entry === "skills/private/.gitkeep") continue;
    const match = /^skills\/([^/]+)\/([^/]+)\/SKILL\.md$/.exec(entry);
    if (!match) continue;
    check(match[1] !== "private", `Git 不得跟踪 private Skill: ${entry}`);
    trackedSkills.set(match[2], match[1]);
  }
  check(
    trackedSkills.size === expected.size,
    `snapshot.json (${expected.size}) 与 Git 跟踪 Skill 数 (${trackedSkills.size}) 不一致`,
  );
  for (const [name, group] of trackedSkills) {
    check(
      expected.get(name) === group,
      `snapshot.json 中 ${name} 的分组 (${expected.get(name) ?? "缺失"}) 与 Git 跟踪目录 (${group}) 不一致`,
    );
  }

  return expected;
}

const REQUIRED_TARBALL_FILES = [
  "package.json",
  "LICENSE",
  "README.md",
  "THIRD_PARTY_NOTICES.md",
  "LICENSES/Apache-2.0.txt",
  "LICENSES/OFL-1.1.txt",
  "LICENSES/MIT-ui-ux-pro-max-skill.txt",
  "cli/dist/cli.js",
  "cli/assets/snapshot.json",
];

const CLEAN_PATHS = [
  "skills",
  "cli",
  "scripts",
  "package.json",
  "package-lock.json",
  "LICENSE",
  "LICENSES",
  "README.md",
  "THIRD_PARTY_NOTICES.md",
  "plugin.json",
  ".claude-plugin",
];

class SmokeFailure extends Error {}

function fail(message) {
  throw new SmokeFailure(message);
}

function check(condition, message) {
  if (!condition) fail(message);
}

function describeRun(run) {
  const args = run.args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(" ");
  return [
    `命令: ${run.alias} ${args}`,
    `退出码: ${run.status}`,
    `stdout:\n${run.stdout.trim() || "(空)"}`,
    `stderr:\n${run.stderr.trim() || "(空)"}`,
  ].join("\n");
}

function git(args) {
  return spawnSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function gitHead() {
  const result = git(["rev-parse", "HEAD"]);
  check(result.status === 0 && /^[0-9a-f]{40}$/.test(result.stdout.trim()), `无法读取 Git HEAD: ${result.stderr}`);
  return result.stdout.trim();
}

function dirtyStatus() {
  const result = git(["status", "--porcelain", "--", ...CLEAN_PATHS]);
  check(result.status === 0, `git status 失败: ${result.stderr}`);
  return result.stdout.trim();
}

function resolveNpmCli() {
  const execPath = process.env.npm_execpath;
  if (execPath && /^npm/i.test(path.basename(execPath)) && existsSync(execPath)) {
    return execPath;
  }
  const candidates = [
    path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function readNpmRegistry() {
  const npmCli = resolveNpmCli();
  const command = npmCli ? process.execPath : isWindows ? "npm.cmd" : "npm";
  const argv = npmCli ? [npmCli, "config", "get", "registry"] : ["config", "get", "registry"];
  const result = spawnSync(command, argv, {
    cwd: repoRoot,
    env: process.env,
    encoding: "utf8",
    shell: !npmCli && isWindows,
    windowsHide: true,
  });
  return result.status === 0 ? result.stdout.trim() : "";
}

/** npm 的 HOME、缓存与日志全部指向临时目录；保留当前生效的 registry，避免临时 HOME 丢失镜像配置。 */
function isolatedNpmEnv() {
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    XDG_CONFIG_HOME: path.join(homeDir, ".config"),
    APPDATA: path.join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(homeDir, "AppData", "Local"),
    npm_config_cache: path.join(tmpRoot, "npm-cache"),
    npm_config_userconfig: path.join(tmpRoot, "npmrc"),
    npm_config_logs_dir: path.join(tmpRoot, "npm-logs"),
    npm_config_update_notifier: "false",
  };
  if (!env.npm_config_registry && npmRegistry) {
    env.npm_config_registry = npmRegistry;
  }
  return env;
}

function runNpm(args, options = {}) {
  const npmCli = resolveNpmCli();
  const command = npmCli ? process.execPath : isWindows ? "npm.cmd" : "npm";
  const argv = npmCli ? [npmCli, ...args] : args;
  const result = spawnSync(command, argv, {
    cwd: options.cwd ?? repoRoot,
    env: isolatedNpmEnv(),
    encoding: "utf8",
    shell: !npmCli && isWindows,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) fail(`无法启动 npm: ${result.error.message}`);
  if (result.status !== 0) {
    fail(
      `npm ${args.join(" ")} 失败（退出码 ${result.status}）\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

function runTar(args, options = {}) {
  const result = spawnSync("tar", args, {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) fail(`无法启动 tar: ${result.error.message}`);
  if (result.status !== 0) fail(`tar ${args.join(" ")} 失败: ${result.stderr}`);
  return result.stdout;
}

function walkFiles(root, base = root, out = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, entry.name);
    if (entry.isSymbolicLink()) fail(`安装包中出现符号链接: ${path.relative(base, abs)}`);
    if (entry.isDirectory()) walkFiles(abs, base, out);
    else out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out;
}

function assertNoForbidden(files, label) {
  const rules = [
    ["private Skill", (file) => /(^|\/)skills\/private(\/|$)/i.test(file)],
    ["占位文件", (file) => path.posix.basename(file) === ".gitkeep"],
    [".env", (file) => /^\.env(\.|$)/i.test(path.posix.basename(file))],
    ["缓存", (file) => /(^|\/)(\.cache|cache|__pycache__)(\/|$)/i.test(file) || /\.log$/i.test(file)],
    ["系统元数据", (file) => /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX)(\/|$)/i.test(file)],
    ["Git 元数据", (file) => /(^|\/)\.git(\/|$)/.test(file)],
  ];
  for (const [kind, matches] of rules) {
    const hits = files.filter(matches);
    check(hits.length === 0, `${label} 不应包含${kind}：${hits.slice(0, 5).join(", ")}`);
  }
}

function requireDir(dir, label) {
  check(existsSync(dir) && statSync(dir).isDirectory(), `${label} 不存在或是符号链接: ${dir}`);
  check(!lstatSync(dir).isSymbolicLink(), `${label} 不应是符号链接: ${dir}`);
}

let tmpRoot;
let toolsDir = "";
let homeDir = "";
let npmRegistry = "";
let cliCount = 0;

function runCli(alias, args, options) {
  const bin = path.join(toolsDir, "node_modules", ".bin", isWindows ? `${alias}.cmd` : alias);
  check(existsSync(bin), `缺少 bin 别名: ${bin}`);
  const env = {
    ...process.env,
    HOME: homeDir,
    USERPROFILE: homeDir,
    XDG_CONFIG_HOME: path.join(homeDir, ".config"),
    APPDATA: path.join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(homeDir, "AppData", "Local"),
    NO_COLOR: "1",
    FORCE_COLOR: "0",
  };
  delete env.SK_DEBUG;
  const result = spawnSync(bin, args, {
    cwd: options.cwd,
    env,
    encoding: "utf8",
    shell: isWindows,
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) fail(`无法执行 ${alias}: ${result.error.message}`);
  const run = { alias, args, status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  cliCount += 1;
  if (options.status !== undefined) {
    check(run.status === options.status, `期望退出码 ${options.status}，实际 ${run.status}\n${describeRun(run)}`);
  }
  return run;
}

function parseJson(run, label) {
  const text = run.stdout.trim();
  check(text.length > 0, `${label}: stdout 为空\n${describeRun(run)}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    fail(`${label}: stdout 不是单个合法 JSON 对象（${error.message}）\n${describeRun(run)}`);
  }
  check(parsed !== null && typeof parsed === "object" && !Array.isArray(parsed), `${label}: JSON 顶层不是对象\n${describeRun(run)}`);
  check(parsed.schemaVersion === 1, `${label}: schemaVersion 应为 1\n${describeRun(run)}`);
  check(typeof parsed.command === "string", `${label}: 缺少 command\n${describeRun(run)}`);
  check(typeof parsed.ok === "boolean", `${label}: 缺少 ok\n${describeRun(run)}`);
  check(typeof parsed.dryRun === "boolean", `${label}: 缺少 dryRun\n${describeRun(run)}`);
  check(parsed.scope === "project" || parsed.scope === "global", `${label}: scope 非法\n${describeRun(run)}`);
  check(Array.isArray(parsed.results), `${label}: results 不是数组\n${describeRun(run)}`);
  check(Array.isArray(parsed.errors), `${label}: errors 不是数组\n${describeRun(run)}`);
  check(parsed.ok === (parsed.errors.length === 0), `${label}: ok 与 errors 不一致\n${describeRun(run)}`);
  return parsed;
}

function runJson(alias, args, cwd, expectedStatus, label) {
  const run = runCli(alias, args, { cwd, status: expectedStatus });
  const json = parseJson(run, label);
  return { run, json };
}

function jsonRun(args, options) {
  const result = runCli("sk", args, { cwd: options.cwd, status: options.status ?? 0 });
  return { run: result, json: parseJson(result, options.label ?? `sk ${args.join(" ")}`) };
}

function installedSkillDirs(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function checkAllSkillFiles(root, label, expectedNames) {
  const actual = installedSkillDirs(root);
  check(actual.length === expectedNames.length, `${label}: 应有 ${expectedNames.length} 个 Skill 目录，实际 ${actual.length}: ${actual.join(", ")}`);
  check(
    actual.every((name, index) => name === expectedNames[index]),
    `${label}: Skill 目录不匹配，实际: ${actual.join(", ")}`,
  );
  for (const name of expectedNames) {
    check(existsSync(path.join(root, name, "SKILL.md")), `${label}: 缺少 ${name}/SKILL.md`);
  }
}

/** 快照以 skills/<group>/<name>/SKILL.md 两级保存，与安装后的扁平目录不同。 */
function checkSnapshotSkills(root, label) {
  requireDir(root, `${label} 根目录`);
  const found = new Map();
  for (const groupEntry of readdirSync(root, { withFileTypes: true })) {
    check(!groupEntry.isSymbolicLink() && groupEntry.isDirectory(), `${label}: 快照根目录下出现非目录项 ${groupEntry.name}`);
    const groupPath = path.join(root, groupEntry.name);
    for (const skillEntry of readdirSync(groupPath, { withFileTypes: true })) {
      check(
        !skillEntry.isSymbolicLink() && skillEntry.isDirectory(),
        `${label}: ${groupEntry.name}/ 下出现非目录项 ${skillEntry.name}`,
      );
      const skillPath = path.join(groupPath, skillEntry.name);
      check(existsSync(path.join(skillPath, "SKILL.md")), `${label}: ${groupEntry.name}/${skillEntry.name} 缺少 SKILL.md`);
      check(!found.has(skillEntry.name), `${label}: Skill ${skillEntry.name} 重复出现`);
      found.set(skillEntry.name, groupEntry.name);
    }
  }
  check(found.size === EXPECTED_SKILLS.size, `${label}: 应有 ${EXPECTED_SKILLS.size} 个 Skill，实际 ${found.size}`);
  for (const [name, group] of EXPECTED_SKILLS) {
    check(found.get(name) === group, `${label}: ${name} 应位于 ${group}，实际 ${found.get(name) ?? "缺失"}`);
  }
}

function step(title, fn) {
  process.stdout.write(`\n▶ ${title}\n`);
  fn();
  process.stdout.write(`  ✓ ${title}\n`);
}

function main() {
  check(Number(process.versions.node.split(".")[0]) >= 22, `需要 Node.js >= 22，当前 ${process.version}`);
  EXPECTED_SKILLS = loadExpectedSkillsFromRepoSnapshot();
  EXPECTED_COUNT = EXPECTED_SKILLS.size;

  const repoPackage = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  check(repoPackage.name === "@koco-co/skills", `根 package.json 的 name 应为 @koco-co/skills，实际 ${repoPackage.name}`);
  check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(repoPackage.version ?? ""), `CLI 版本应为合法 semver，实际 ${repoPackage.version}`);
  check(repoPackage.bin?.sk && repoPackage.bin?.skill && repoPackage.bin?.skills, "根 package.json 缺少 sk/skill/skills bin 别名");

  npmRegistry = readNpmRegistry();
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), "agent-skills-smoke-"));
  homeDir = path.join(tmpRoot, "home");
  toolsDir = path.join(tmpRoot, "tools");
  const tarballsDir = path.join(tmpRoot, "tarballs");
  for (const dir of [homeDir, toolsDir, tarballsDir]) mkdirSync(dir, { recursive: true });
  const projectBasic = path.join(tmpRoot, "project-basic");
  const projectDry = path.join(tmpRoot, "project-dry");
  const projectNoYes = path.join(tmpRoot, "project-no-yes");
  const projectClaude = path.join(tmpRoot, "project-claude");
  const projectGlobal = path.join(tmpRoot, "project-global");
  for (const dir of [projectBasic, projectDry, projectNoYes, projectClaude, projectGlobal]) mkdirSync(dir, { recursive: true });
  process.stdout.write(`临时目录: ${tmpRoot}\n`);

  const cleanBefore = dirtyStatus();
  if (!allowDirty) {
    check(
      cleanBefore === "",
      `打包冒烟要求打包相关路径的工作区干净；当前变更:\n${cleanBefore}\n请先提交，或仅在本地调试时设置 SMOKE_ALLOW_DIRTY=1 跳过本断言。`,
    );
  } else if (cleanBefore !== "") {
    process.stdout.write(`注意: SMOKE_ALLOW_DIRTY=1，跳过干净工作区断言；当前变更:\n${cleanBefore}\n`);
  }

  let tarball = "";
  step("npm pack 并校验 tarball 清单", () => {
    runNpm(["pack", "--pack-destination", tarballsDir, "--loglevel=error"]);
    const tarballs = readdirSync(tarballsDir).filter((name) => name.endsWith(".tgz"));
    check(tarballs.length === 1, `应生成 1 个 tarball，实际 ${tarballs.length} 个: ${tarballs.join(", ")}`);
    tarball = path.join(tarballsDir, tarballs[0]);

    // 在 tarball 所在目录以相对文件名调用 tar：Windows 上 GNU tar 会把 `C:\...` 里的盘符当成远程主机。
    const rawEntries = runTar(["-tzf", path.basename(tarball)], { cwd: path.dirname(tarball) })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    check(rawEntries.length > 0, "tarball 文件清单为空");
    check(rawEntries.every((entry) => entry.startsWith("package/")), "tarball 条目应全部位于 package/ 下");
    const entries = rawEntries.map((entry) => entry.slice("package/".length));
    assertNoForbidden(entries, "tarball");

    for (const required of REQUIRED_TARBALL_FILES) {
      check(entries.includes(required), `tarball 缺少必需文件: ${required}`);
    }
    const skillEntries = entries.filter((entry) => /^cli\/assets\/skills\/[^/]+\/[^/]+\/SKILL\.md$/.test(entry));
    const entryNames = skillEntries.map((entry) => entry.split("/")[4]).sort();
    check(entryNames.length === EXPECTED_SKILLS.size, `tarball 中 SKILL.md 数量应为 ${EXPECTED_SKILLS.size}，实际 ${entryNames.length}`);
    check(
      entryNames.every((name) => EXPECTED_SKILLS.has(name)),
      `tarball 中的 Skill 与预期不符: ${entryNames.join(", ")}`,
    );
  });

  let installedPkg = "";
  let snapshot;
  let head = "";

  step("干净临时目录安装 tarball 并校验安装内容", () => {
    runNpm([
      "install",
      "--prefix",
      toolsDir,
      "--no-audit",
      "--no-fund",
      "--no-package-lock",
      "--ignore-scripts",
      "--loglevel=error",
      tarball,
    ]);
    installedPkg = path.join(toolsDir, "node_modules", "@koco-co", "skills");
    requireDir(installedPkg, "安装后的 @koco-co/skills");
    for (const alias of ["sk", "skill", "skills"]) {
      check(existsSync(path.join(toolsDir, "node_modules", ".bin", isWindows ? `${alias}.cmd` : alias)), `缺少 bin 别名: ${alias}`);
    }
    const installedPackage = JSON.parse(readFileSync(path.join(installedPkg, "package.json"), "utf8"));
    check(installedPackage.name === "@koco-co/skills", "安装后的 package name 不正确");
    check(installedPackage.version === repoPackage.version, `安装后的版本 ${installedPackage.version} 与源码 ${repoPackage.version} 不一致`);
    check(
      installedPackage.bin?.sk && installedPackage.bin?.skill && installedPackage.bin?.skills,
      "安装后的 package.json 缺少三个 bin 别名",
    );
    for (const required of ["LICENSE", "README.md", "THIRD_PARTY_NOTICES.md", "LICENSES/Apache-2.0.txt", "LICENSES/OFL-1.1.txt", "LICENSES/MIT-ui-ux-pro-max-skill.txt"]) {
      check(existsSync(path.join(installedPkg, required)), `安装包缺少 ${required}`);
    }
    requireDir(path.join(installedPkg, "cli", "assets", "skills"), "安装包快照 skills 目录");
    assertNoForbidden(walkFiles(installedPkg), "安装包");

    const snapshotPath = path.join(installedPkg, "cli", "assets", "snapshot.json");
    check(existsSync(snapshotPath), "安装包缺少 cli/assets/snapshot.json");
    snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    check(snapshot.schemaVersion === 1, `snapshot.schemaVersion 应为 1，实际 ${snapshot.schemaVersion}`);
    check(typeof snapshot.commit === "string" && /^[0-9a-f]{40}$/.test(snapshot.commit), `snapshot.commit 非法: ${snapshot.commit}`);
    check(!Number.isNaN(Date.parse(snapshot.generatedAt)), `snapshot.generatedAt 非法: ${snapshot.generatedAt}`);
    check(Array.isArray(snapshot.skills) && snapshot.skills.length === EXPECTED_SKILLS.size, `snapshot.skills 应有 ${EXPECTED_SKILLS.size} 项`);
    const seen = new Map();
    for (const skill of snapshot.skills) {
      check(typeof skill.name === "string" && typeof skill.group === "string", "snapshot skill 缺少 name/group");
      check(typeof skill.description === "string" && skill.description.trim() !== "", `snapshot skill ${skill.name} 缺少 description`);
      check(Array.isArray(skill.platforms), `snapshot skill ${skill.name} 缺少 platforms`);
      check(EXPECTED_SKILLS.get(skill.name) === skill.group, `snapshot skill ${skill.name} 分组应为 ${EXPECTED_SKILLS.get(skill.name)}，实际 ${skill.group}`);
      seen.set(skill.name, skill.group);
    }
    check(seen.size === EXPECTED_SKILLS.size, "snapshot 中存在重复或缺失的 Skill");
    checkSnapshotSkills(path.join(installedPkg, "cli", "assets", "skills"), "安装包快照");

    head = gitHead();
    check(snapshot.commit === head, `snapshot.commit (${snapshot.commit}) 应与 HEAD (${head}) 一致；请重新生成并提交快照所在版本后再冒烟`);
    const afterPack = dirtyStatus();
    if (!allowDirty) {
      check(afterPack === "", `npm pack 后打包相关路径出现未提交变更:\n${afterPack}`);
    }
  });

  const expectedNames = [...EXPECTED_SKILLS.keys()].sort();
  const sampleSkill = expectedNames[0];
  check(Boolean(sampleSkill), "快照中缺少可用于冒烟测试的 Skill");

  step("version 文案、--json 与三个 bin 别名", () => {
    const text = runCli("sk", ["version"], { cwd: projectBasic, status: 0 });
    check(text.stdout.includes(`@koco-co/skills ${repoPackage.version}`), `version 文本缺少包名与版本:\n${text.stdout}`);
    check(text.stdout.includes(`Skills: ${EXPECTED_COUNT}`), `version 文本缺少 Skills: ${EXPECTED_COUNT}:\n${text.stdout}`);

    for (const alias of ["sk", "skill", "skills"]) {
      const { run, json } = runJson(alias, ["version", "--json"], projectBasic, 0, `${alias} version --json`);
      check(json.command === "version", `${alias}: command 应为 version`);
      check(json.ok === true && json.dryRun === false && json.scope === "project", `${alias}: version JSON 基本字段不正确\n${describeRun(run)}`);
      check(json.results.length === 0 && json.errors.length === 0, `${alias}: version 不应有 results/errors`);
      check(json.version?.name === "@koco-co/skills", `${alias}: version.name 不正确`);
      check(json.version?.version === repoPackage.version, `${alias}: version.version 不正确`);
      check(json.version?.snapshot?.skillCount === EXPECTED_COUNT, `${alias}: snapshot.skillCount 应为 ${EXPECTED_COUNT}`);
      check(json.version?.snapshot?.commit === snapshot.commit, `${alias}: snapshot.commit 不一致`);
    }
  });

  step("全新项目 list --json / --installed", () => {
    const { run, json } = jsonRun(["list", "--json"], { cwd: projectBasic, label: "全新项目 list --json" });
    check(json.command === "list" && json.ok === true && json.dryRun === false && json.scope === "project", `list JSON 基本字段不正确\n${describeRun(run)}`);
    check(json.errors.length === 0, "list 不应有 errors");
    const names = new Set(json.results.map((row) => row.skill));
    check(names.size === EXPECTED_COUNT && expectedNames.every((name) => names.has(name)), `list 应覆盖全部 ${EXPECTED_COUNT} 个 Skill`);
    check(json.results.every((row) => row.status === "missing"), "全新项目的所有目标状态都应为 missing");
    check(json.results.every((row) => typeof row.agent === "string" && typeof row.path === "string" && typeof row.group === "string"), "list 行缺少 agent/path/group");

    const installed = runCli("sk", ["list", "--installed", "--json"], { cwd: projectBasic, status: 0 });
    const installedJson = parseJson(installed, "全新项目 list --installed --json");
    check(installedJson.results.length === 0, "全新项目 list --installed 应为空");
  });

  step("项目内 install --yes --json 与幂等重装", () => {
    const { run, json } = jsonRun(["install", "--yes", "--json"], { cwd: projectBasic, label: "首次安装" });
    check(json.command === "install" && json.ok === true && json.dryRun === false && json.scope === "project", `install JSON 基本字段不正确\n${describeRun(run)}`);
    check(json.results.length === EXPECTED_COUNT, `install 应返回 ${EXPECTED_COUNT} 项结果，实际 ${json.results.length}`);
    check(json.results.every((item) => item.action === "installed"), "首次安装所有结果 action 应为 installed");
    check(new Set(json.results.map((item) => item.skill)).size === EXPECTED_COUNT, `install 结果应覆盖 ${EXPECTED_COUNT} 个 Skill`);
    check(json.errors.length === 0, "首次安装不应有 errors");

    const agentsRoot = path.join(projectBasic, ".agents", "skills");
    requireDir(agentsRoot, "项目 .agents/skills");
    checkAllSkillFiles(agentsRoot, "项目安装", expectedNames);
    check(!existsSync(path.join(projectBasic, ".claude")), "未指定 claude 时不应写入项目 .claude");
    check(!existsSync(path.join(homeDir, ".agents")), "项目级安装不应写入 HOME");
    for (const name of expectedNames) {
      const installedFile = readFileSync(path.join(agentsRoot, name, "SKILL.md"));
      const group = EXPECTED_SKILLS.get(name);
      const snapshotFile = readFileSync(path.join(installedPkg, "cli", "assets", "skills", group, name, "SKILL.md"));
      check(installedFile.equals(snapshotFile), `${name}/SKILL.md 与内置快照内容不一致`);
    }

    const { json: again } = jsonRun(["install", "--yes", "--json"], { cwd: projectBasic, label: "幂等重装" });
    check(again.ok === true && again.results.length === EXPECTED_COUNT, `幂等重装应返回 ${EXPECTED_COUNT} 项结果`);
    check(again.results.every((item) => item.action === "skipped"), "幂等重装所有结果 action 应为 skipped");
    check(again.errors.length === 0, "幂等重装不应有 errors");
  });

  step("list 反映已安装状态", () => {
    const { json } = jsonRun(["list", "--json"], { cwd: projectBasic, label: "已安装 list --json" });
    const present = json.results.filter((row) => row.status !== "missing");
    check(present.length === EXPECTED_COUNT, `应有 ${EXPECTED_COUNT} 行已安装状态，实际 ${present.length}`);
    for (const name of expectedNames) {
      const row = present.find((item) => item.skill === name);
      check(row, `list 缺少已安装的 ${name}`);
      check(row.status === "same", `${name} 状态应为 same，实际 ${row.status}`);
      check(row.path.endsWith(`.agents/skills/${name}`), `${name} 的 path 应为 .agents/skills/${name}，实际 ${row.path}`);
      check(row.agent === "universal", `${name} 的 agent 应为 universal，实际 ${row.agent}`);
    }
    const installed = runCli("sk", ["list", "--installed", "--json"], { cwd: projectBasic, status: 0 });
    const installedJson = parseJson(installed, "已安装 list --installed --json");
    check(installedJson.results.length === EXPECTED_COUNT, `list --installed 应返回 ${EXPECTED_COUNT} 行，实际 ${installedJson.results.length}`);
    check(installedJson.results.every((row) => row.status === "same"), "list --installed 的行状态都应为 same");
  });

  let originalSample = null;
  step("update：只刷新 differs 项，dry-run 不写入", () => {
    const target = path.join(projectBasic, ".agents", "skills", sampleSkill, "SKILL.md");
    originalSample = readFileSync(target);
    appendFileSync(target, "\n<!-- smoke: 本地修改 -->\n");

    const listed = runCli("sk", ["list", "--json"], { cwd: projectBasic, status: 0 });
    const listedJson = parseJson(listed, "修改后 list --json");
    const row = listedJson.results.find((item) => item.skill === sampleSkill && item.path.endsWith(`.agents/skills/${sampleSkill}`));
    check(row?.status === "differs", `本地修改后 ${sampleSkill} 状态应为 differs，实际 ${row?.status}`);

    const { run: dryRun, json: dry } = jsonRun(["update", "--dry-run", "--json"], { cwd: projectBasic, label: "update --dry-run --json" });
    check(dry.command === "update" && dry.ok === true && dry.dryRun === true && dry.scope === "project", `update dry-run JSON 基本字段不正确\n${describeRun(dryRun)}`);
    check(dry.results.length === 1 && dry.results[0].skill === sampleSkill && dry.results[0].action === "updated", `update dry-run 应只列出 ${sampleSkill} 且 action 为 updated`);
    check(dry.errors.length === 0, "update dry-run 不应有 errors");
    check(readFileSync(target).equals(Buffer.concat([originalSample, Buffer.from("\n<!-- smoke: 本地修改 -->\n")])), "update --dry-run 不应改写文件");

    const { json: update } = jsonRun(["update", "--yes", "--json"], { cwd: projectBasic, label: "update --yes --json" });
    check(update.command === "update" && update.ok === true && update.dryRun === false && update.scope === "project", "update JSON 基本字段不正确");
    check(update.results.length === 1 && update.results[0].skill === sampleSkill && update.results[0].action === "updated", `update 应只更新 ${sampleSkill} 且 action 为 updated`);
    check(update.errors.length === 0, "update 不应有 errors");
    check(readFileSync(target).equals(originalSample), `update 后 ${sampleSkill}/SKILL.md 应与内置快照一致`);
  });

  step("冲突退出码 3、force 覆盖、卸载与安全约束", () => {
    const target = path.join(projectBasic, ".agents", "skills", sampleSkill, "SKILL.md");
    appendFileSync(target, "\n<!-- smoke: 第二次本地修改 -->\n");
    const mutated = readFileSync(target);

    const { run: conflictRun, json: conflict } = jsonRun(["install", "--yes", "--json"], {
      cwd: projectBasic,
      status: 3,
      label: "冲突 install --yes --json",
    });
    check(conflict.ok === false && conflict.command === "install" && conflict.dryRun === false, `冲突 JSON 基本字段不正确\n${describeRun(conflictRun)}`);
    const conflictItem = conflict.results.find((item) => item.skill === sampleSkill);
    check(conflictItem?.action === "conflict", `${sampleSkill} 结果 action 应为 conflict，实际 ${conflictItem?.action}`);
    check(conflict.errors.length === 1 && conflict.errors[0].skill === sampleSkill && conflict.errors[0].code === "E_CONFLICT", `冲突 errors 应只包含 ${sampleSkill} 的 E_CONFLICT`);
    check(readFileSync(target).equals(mutated), "未加 --force 的冲突不应改写文件");

    const { json: forced } = jsonRun(["install", "--yes", "--force", "--json"], { cwd: projectBasic, label: "force 覆盖安装" });
    check(forced.ok === true && forced.dryRun === false && forced.errors.length === 0, "force 安装应成功且无 errors");
    check(forced.results.length === EXPECTED_COUNT, `force 安装应返回 ${EXPECTED_COUNT} 项结果`);
    const forcedItem = forced.results.find((item) => item.skill === sampleSkill);
    check(forcedItem?.action === "installed", `force 安装 ${sampleSkill} 的 action 应为 installed，实际 ${forcedItem?.action}`);
    check(readFileSync(target).equals(originalSample), `force 安装后 ${sampleSkill}/SKILL.md 应恢复为内置快照内容`);

    const missingSkill = runCli("sk", ["uninstall", "--yes", "--json"], { cwd: projectBasic, status: 2 });
    const missingSkillJson = parseJson(missingSkill, "非交互 uninstall 缺少 --skill");
    check(missingSkillJson.ok === false && missingSkillJson.errors.some((error) => error.code === "E_USAGE"), "非交互卸载缺少 --skill 应返回 E_USAGE");
    check(installedSkillDirs(path.join(projectBasic, ".agents", "skills")).length === EXPECTED_COUNT, "缺少 --skill 的卸载不应删除任何 Skill");

    const { json: removed } = jsonRun(["uninstall", "--skill", sampleSkill, "--yes", "--json"], { cwd: projectBasic, label: `uninstall --skill ${sampleSkill}` });
    check(removed.command === "uninstall" && removed.ok === true && removed.dryRun === false && removed.scope === "project", "uninstall JSON 基本字段不正确");
    check(removed.results.length === 1 && removed.results[0].skill === sampleSkill && removed.results[0].action === "removed", `uninstall 应只删除 ${sampleSkill} 且 action 为 removed`);
    check(removed.errors.length === 0, "uninstall 不应有 errors");
    check(!existsSync(path.join(projectBasic, ".agents", "skills", sampleSkill)), `卸载后 ${sampleSkill} 目录仍存在`);
    check(installedSkillDirs(path.join(projectBasic, ".agents", "skills")).length === EXPECTED_COUNT - 1, `卸载后应剩余 ${EXPECTED_COUNT - 1} 个 Skill`);
  });

  step("非交互/--json 安全约束与 dry-run 零写入", () => {
    const noYes = runCli("sk", ["install", "--json"], { cwd: projectNoYes, status: 2 });
    const noYesJson = parseJson(noYes, "install --json 缺少 --yes");
    check(noYesJson.ok === false && noYesJson.errors.some((error) => error.code === "E_CONFIRM_REQUIRED"), "install --json 缺少 --yes 应返回 E_CONFIRM_REQUIRED");
    check(!existsSync(path.join(projectNoYes, ".agents")), "缺少 --yes 的 install --json 不应写入文件");

    const dryRun = runCli("sk", ["install", "--dry-run", "--json"], { cwd: projectDry, status: 0 });
    const dryJson = parseJson(dryRun, "install --dry-run --json");
    check(dryJson.command === "install" && dryJson.ok === true && dryJson.dryRun === true && dryJson.errors.length === 0, "install dry-run JSON 基本字段不正确");
    check(dryJson.results.length === EXPECTED_COUNT && dryJson.results.every((item) => item.action === "installed"), `install dry-run 应列出 ${EXPECTED_COUNT} 个将安装项`);
    check(!existsSync(path.join(projectDry, ".agents")), "install --dry-run 不应创建 .agents 目录");
    check(!existsSync(path.join(homeDir, ".agents", "skills", sampleSkill)), "项目级 dry-run 不应写入 HOME");
  });

  step("claude agent 同时写 .agents/skills 与 .claude/skills", () => {
    const { json } = jsonRun(["install", "claude", "--yes", "--json"], { cwd: projectClaude, label: "install claude" });
    check(json.command === "install" && json.ok === true && json.scope === "project" && json.errors.length === 0, "install claude JSON 基本字段不正确");
    check(json.results.length === EXPECTED_COUNT * 2, `install claude 应返回 ${EXPECTED_COUNT * 2} 项结果，实际 ${json.results.length}`);
    check(json.results.every((item) => item.action === "installed"), "install claude 所有结果 action 应为 installed");
    const agentsRoot = path.join(projectClaude, ".agents", "skills");
    const claudeRoot = path.join(projectClaude, ".claude", "skills");
    requireDir(agentsRoot, "claude 安装 .agents/skills");
    requireDir(claudeRoot, "claude 安装 .claude/skills");
    checkAllSkillFiles(agentsRoot, ".agents/skills", expectedNames);
    checkAllSkillFiles(claudeRoot, ".claude/skills", expectedNames);
    const paths = json.results.map((item) => item.path);
    check(paths.some((value) => value.endsWith(`.agents/skills/${sampleSkill}`)), "install claude 结果缺少 .agents 目标");
    check(paths.some((value) => value.endsWith(`.claude/skills/${sampleSkill}`)), "install claude 结果缺少 .claude 目标");
  });

  step("全局安装、全局 list 与全局卸载（临时 HOME）", () => {
    const { json } = jsonRun(["install", "-g", "--yes", "--json"], { cwd: projectGlobal, label: "install -g" });
    check(json.command === "install" && json.ok === true && json.scope === "global" && json.dryRun === false && json.errors.length === 0, "install -g JSON 基本字段不正确");
    check(json.results.length === EXPECTED_COUNT && json.results.every((item) => item.action === "installed"), `install -g 应安装 ${EXPECTED_COUNT} 个 Skill`);
    const globalRoot = path.join(homeDir, ".agents", "skills");
    requireDir(globalRoot, "全局 .agents/skills");
    checkAllSkillFiles(globalRoot, "全局安装", expectedNames);
    check(!existsSync(path.join(projectGlobal, ".agents")), "全局安装不应写入当前项目");

    const { json: listed } = jsonRun(["list", "-g", "--installed", "--json"], { cwd: projectGlobal, label: "list -g --installed" });
    check(listed.scope === "global" && listed.results.length === EXPECTED_COUNT, `list -g --installed 应返回 ${EXPECTED_COUNT} 行，实际 ${listed.results.length}`);
    check(listed.results.every((row) => row.status === "same"), "list -g --installed 的行状态都应为 same");
    check(listed.results.every((row) => row.path.endsWith(`.agents/skills/${row.skill}`)), "list -g 的 path 应指向临时 HOME 的 .agents/skills");

    const { json: removed } = jsonRun(["uninstall", "-g", "--skill", sampleSkill, "--yes", "--json"], { cwd: projectGlobal, label: `uninstall -g --skill ${sampleSkill}` });
    check(removed.command === "uninstall" && removed.ok === true && removed.scope === "global" && removed.errors.length === 0, "uninstall -g JSON 基本字段不正确");
    check(removed.results.length === 1 && removed.results[0].skill === sampleSkill && removed.results[0].action === "removed", `uninstall -g 应只删除 ${sampleSkill}`);
    check(!existsSync(path.join(globalRoot, sampleSkill)), `全局卸载后 ${sampleSkill} 目录仍存在`);
    check(installedSkillDirs(globalRoot).length === EXPECTED_COUNT - 1, `全局卸载后应剩余 ${EXPECTED_COUNT - 1} 个 Skill`);
  });
}

let succeeded = false;
try {
  main();
  succeeded = true;
} catch (error) {
  process.stdout.write(`\n✗ 打包冒烟失败: ${error instanceof SmokeFailure ? error.message : error.stack ?? error}\n`);
} finally {
  if (tmpRoot) {
    if (!succeeded || keepTmp) {
      process.stdout.write(`临时目录保留供排查: ${tmpRoot}\n`);
    } else {
      rmSync(tmpRoot, { recursive: true, force: true });
      process.stdout.write("\n打包冒烟全部通过；临时目录已清理。\n");
    }
  }
  process.exitCode = succeeded ? 0 : 1;
}

if (succeeded) {
  process.stdout.write(`CLI 调用次数: ${cliCount}，实际 HOME 未参与写入。\n`);
}
