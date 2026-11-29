#!/usr/bin/env node
// 从 mattpocock/skills 重新生成 grill-me skill。
//
// 上游的 grill-me skill 只是一个转发到 “grilling” skill 的薄包装。
// 本仓库改为分发一个合并后的 skill：grill-me 的 frontmatter
// （仅手动调用）+ grilling 的正文。

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const UPSTREAM_BASE =
  "https://raw.githubusercontent.com/mattpocock/skills/main";

const SOURCES = {
  wrapper: "skills/productivity/grill-me/SKILL.md",
  grilling: "skills/productivity/grilling/SKILL.md",
  openai: "skills/productivity/grill-me/agents/openai.yaml",
};

const OUTPUTS = {
  skill: "skills/grill-me/SKILL.md",
  mirror: ".agents/skills/grill-me/SKILL.md",
  openai: "skills/grill-me/agents/openai.yaml",
};

async function fetchText(pathname) {
  const url = `${UPSTREAM_BASE}/${pathname}`;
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

  throw new Error(`获取 ${url} 失败（已重试 3 次）：${lastError.message}`);
}

function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    throw new Error("缺少 YAML frontmatter");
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

const [wrapperText, grillingText, openaiText] = await Promise.all([
  fetchText(SOURCES.wrapper),
  fetchText(SOURCES.grilling),
  fetchText(SOURCES.openai),
]);

const wrapper = splitFrontmatter(wrapperText);
const grilling = splitFrontmatter(grillingText);
const frontmatter = setName(wrapper.frontmatter, "grill-me");
const body = grilling.body.trim();

if (!body) {
  throw new Error("上游 grilling 正文为空");
}
if (!/^description\s*:/m.test(frontmatter)) {
  throw new Error("合并后的 frontmatter 缺少 description");
}
if (!openaiText.trim()) {
  throw new Error("上游 openai.yaml 为空");
}

const skill = `---\n${frontmatter}\n---\n\n${body}\n`;
const check = process.argv.includes("--check");
let dirty = false;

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

await emit(OUTPUTS.skill, skill);
await emit(OUTPUTS.mirror, skill);
await emit(OUTPUTS.openai, normalize(openaiText));

if (check && dirty) {
  console.error(
    "\n生成文件已过期，请运行：node scripts/sync-skill.mjs",
  );
  process.exit(1);
}
