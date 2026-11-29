#!/usr/bin/env node
// 从上游仓库同步 Skill，并重建 DSH 镜像。
//
// `sources.json` 登记需要自动跟踪的上游 Skill；未登记的自建 Skill
// 直接放在 `skills/<name>/`，脚本只负责把它们镜像到 `.agents/skills/`。

import {
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES_FILE = "sources.json";
const SKILLS_DIR = "skills";
const MIRROR_DIR = ".agents/skills";
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF_NAME = /^[A-Za-z0-9._/-]+$/;

const check = process.argv.includes("--check");
let dirty = false;

function fail(message) {
  throw new Error(message);
}

function assertRelativePath(pathname, label) {
  if (
    typeof pathname !== "string" ||
    !pathname ||
    pathname.startsWith("/") ||
    pathname.split("/").includes("..")
  ) {
    fail(`${label} 必须是上游仓库内的相对路径：${String(pathname)}`);
  }
}

async function fetchText(url) {
  let lastError;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "koco-co/skills-sync" },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  fail(`拉取 ${url} 失败（已重试 3 次）：${lastError.message}`);
}

function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    fail("缺少 YAML frontmatter");
  }
  return {
    frontmatter: match[1].replace(/\r\n/g, "\n"),
    body: text.slice(match[0].length).replace(/\r\n/g, "\n"),
  };
}

function setName(frontmatter, name) {
  const lines = frontmatter.split("\n");
  const index = lines.findIndex((line) => /^name\s*:/.test(line));
  const value = `name: ${name}`;

  if (index === -1) {
    lines.unshift(value);
  } else {
    lines[index] = value;
  }

  return lines.join("\n");
}

function normalize(text) {
  return `${text.replace(/\r\n/g, "\n").trimEnd()}\n`;
}

async function loadSources() {
  const text = await readFile(join(ROOT, SOURCES_FILE), "utf8");
  const sources = JSON.parse(text);

  if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
    fail(`${SOURCES_FILE} 必须是一个以 skill 名称为键的对象`);
  }

  for (const [name, entry] of Object.entries(sources)) {
    if (!SKILL_NAME.test(name)) {
      fail(`skill 名称不合法：${name}`);
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      fail(`${name} 的配置必须是对象`);
    }
    if (!REPO_NAME.test(entry.repo ?? "")) {
      fail(`${name}.repo 必须是 "owner/repo" 形式`);
    }
    if (!REF_NAME.test(entry.ref ?? "")) {
      fail(`${name}.ref 必须是合法的 Git ref`);
    }
    assertRelativePath(entry.body, `${name}.body`);
    if (entry.frontmatter !== undefined) {
      assertRelativePath(entry.frontmatter, `${name}.frontmatter`);
    }

    for (const [source, output] of Object.entries(entry.files ?? {})) {
      assertRelativePath(source, `${name}.files 的源路径`);
      assertRelativePath(output, `${name}.files 的输出路径`);
      if (!output.startsWith(`${SKILLS_DIR}/${name}/`)) {
        fail(`${name}.files 的输出必须位于 ${SKILLS_DIR}/${name}/ 下：${output}`);
      }
    }
  }

  return sources;
}

async function emit(pathname, content) {
  const path = join(ROOT, pathname);
  let current = "";

  try {
    current = await readFile(path, "utf8");
  } catch {
    // 文件不存在也视为过期。
  }

  if (current === content) {
    console.log(`已是最新：${pathname}`);
    return;
  }

  dirty = true;
  if (check) {
    console.log(`需要更新：${pathname}`);
    return;
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  console.log(`已写入：${pathname}`);
}

async function syncSources() {
  const sources = await loadSources();
  const cache = new Map();

  const get = (base, pathname) => {
    const url = `${base}/${pathname}`;
    if (!cache.has(url)) {
      cache.set(url, fetchText(url));
    }
    return cache.get(url);
  };

  for (const [name, entry] of Object.entries(sources)) {
    const base = `https://raw.githubusercontent.com/${entry.repo}/${entry.ref}`;
    const frontmatterPath = entry.frontmatter ?? entry.body;
    const [frontmatterText, bodyText] = await Promise.all([
      get(base, frontmatterPath),
      get(base, entry.body),
    ]);

    const wrapper = splitFrontmatter(frontmatterText);
    const bodySource = splitFrontmatter(bodyText);
    const frontmatter = setName(wrapper.frontmatter, name);
    const body = bodySource.body.trim();

    if (!body) {
      fail(`${name} 的上游正文为空`);
    }
    if (!/^description\s*:/m.test(frontmatter)) {
      fail(`${name} 合并后的 frontmatter 缺少 description`);
    }

    await emit(
      `${SKILLS_DIR}/${name}/SKILL.md`,
      `---\n${frontmatter}\n---\n\n${body}\n`,
    );

    for (const [source, output] of Object.entries(entry.files ?? {})) {
      const content = await get(base, source);
      if (!content.trim()) {
        fail(`${name} 的上游文件为空：${source}`);
      }
      await emit(output, normalize(content));
    }
  }
}

async function listFiles(root) {
  const files = [];

  async function walk(directory, prefix = "") {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name), relative);
      } else if (entry.isFile()) {
        files.push(relative);
      } else {
        fail(`镜像目录中存在不支持的文件类型：${join(directory, entry.name)}`);
      }
    }
  }

  await walk(root);
  return files;
}

async function treesEqual(left, right) {
  let leftFiles;
  let rightFiles;

  try {
    [leftFiles, rightFiles] = await Promise.all([
      listFiles(left),
      listFiles(right),
    ]);
  } catch {
    return false;
  }

  if (leftFiles.length !== rightFiles.length) {
    return false;
  }
  if (leftFiles.some((file, index) => file !== rightFiles[index])) {
    return false;
  }

  for (const file of leftFiles) {
    const [leftContent, rightContent] = await Promise.all([
      readFile(join(left, file)),
      readFile(join(right, file)),
    ]);
    if (!leftContent.equals(rightContent)) {
      return false;
    }
  }

  return true;
}

async function mirrorSkills() {
  const sourceRoot = join(ROOT, SKILLS_DIR);
  const mirrorRoot = join(ROOT, MIRROR_DIR);
  const sourceNames = new Set();
  const entries = await readdir(sourceRoot, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }

    const source = join(sourceRoot, entry.name);
    try {
      await readFile(join(source, "SKILL.md"));
    } catch {
      continue;
    }
    sourceNames.add(entry.name);

    const mirror = join(mirrorRoot, entry.name);
    if (await treesEqual(source, mirror)) {
      console.log(`镜像已是最新：${MIRROR_DIR}/${entry.name}`);
      continue;
    }

    dirty = true;
    if (check) {
      console.log(`需要更新镜像：${MIRROR_DIR}/${entry.name}`);
      continue;
    }

    await rm(mirror, { recursive: true, force: true });
    await mkdir(dirname(mirror), { recursive: true });
    await cp(source, mirror, { recursive: true });
    console.log(`已更新镜像：${MIRROR_DIR}/${entry.name}`);
  }

  let mirrors = [];
  try {
    mirrors = await readdir(mirrorRoot, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of mirrors) {
    if (
      !entry.isDirectory() ||
      entry.name.startsWith(".") ||
      sourceNames.has(entry.name)
    ) {
      continue;
    }

    dirty = true;
    if (check) {
      console.log(`需要移除镜像：${MIRROR_DIR}/${entry.name}`);
      continue;
    }

    await rm(join(mirrorRoot, entry.name), { recursive: true, force: true });
    console.log(`已移除镜像：${MIRROR_DIR}/${entry.name}`);
  }
}

await syncSources();
await mirrorSkills();

if (check && dirty) {
  console.error(
    "\n生成文件或镜像已过期，请运行：node scripts/sync-skills.mjs",
  );
  process.exit(1);
}
