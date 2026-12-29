#!/usr/bin/env node
// 生成根 plugin.json 客户端使用的扁平插件产物（skills/<name>/SKILL.md）。
// 产物只写入仓库外的指定目录，不提交进 main；发布由 publish-flat 工作流完成。
//
// 用法：node scripts/build-flat.mjs --out <仓库外目录> [--force]

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFlatArtifact } from "./lib/flat.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  let out = null;
  let force = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      out = argv[index + 1] ?? null;
      index += 1;
    } else if (arg.startsWith("--out=")) {
      out = arg.slice("--out=".length);
    } else if (arg === "--force") {
      force = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!out) {
    throw new Error("缺少 --out <目录>");
  }
  return { out, force };
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`用法错误：${error.message}`);
    console.error("用法：node scripts/build-flat.mjs --out <仓库外目录> [--force]");
    process.exitCode = 2;
    return;
  }

  const { out, skillCount, fileCount } = await buildFlatArtifact(ROOT, options.out, {
    force: options.force,
  });
  console.log(`已生成扁平插件产物：${skillCount} 个 Skill，${fileCount} 个文件 -> ${out}`);
}

main().catch((error) => {
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
