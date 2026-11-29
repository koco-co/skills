#!/usr/bin/env node
// Regenerate the grill-me skill from mattpocock/skills.
//
// The upstream grill-me skill is a thin wrapper that delegates to the
// "grilling" skill. This repository ships one merged skill instead: the
// grill-me frontmatter (manual invocation only) plus the grilling body.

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

  throw new Error(`Failed to fetch ${url}: ${lastError.message}`);
}

function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) {
    throw new Error("missing YAML frontmatter");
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
  throw new Error("grilling body is empty");
}
if (!/^description\s*:/m.test(frontmatter)) {
  throw new Error("merged frontmatter has no description");
}
if (!openaiText.trim()) {
  throw new Error("upstream openai.yaml is empty");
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
    // Missing output counts as out of date.
  }

  if (current === content) {
    console.log(`up to date ${pathname}`);
    return;
  }

  dirty = true;
  if (check) {
    console.log(`out of date ${pathname}`);
    return;
  }

  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  console.log(`wrote ${pathname}`);
}

await emit(OUTPUTS.skill, skill);
await emit(OUTPUTS.mirror, skill);
await emit(OUTPUTS.openai, normalize(openaiText));

if (check && dirty) {
  console.error(
    "\nGenerated files are out of date. Run: node scripts/sync-skill.mjs",
  );
  process.exit(1);
}
