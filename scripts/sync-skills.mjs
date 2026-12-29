#!/usr/bin/env node
// 同步上游 Skill 或生成 CLI 快照的入口脚本（仅负责参数解析与模块调度）。
//
// 用法：
//   node scripts/sync-skills.mjs                  # 拉取并同步上游 Skill 到 skills/
//   node scripts/sync-skills.mjs --check          # 仅检查上游是否过期（不写盘、不碰 $HOME）
//   node scripts/sync-skills.mjs --assets         # 由 Git 跟踪的 skills/ 生成 cli/assets/ 快照
//   node scripts/sync-skills.mjs --assets --check # 校验快照与 skills/ 一致（不写盘）

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkAssets, writeAssets } from "./lib/assets.mjs";
import { syncSources } from "./lib/sync.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const USAGE = `用法：
  node scripts/sync-skills.mjs                  拉取上游并写入 skills/
  node scripts/sync-skills.mjs --check          只检查上游是否过期，不写盘、不碰 $HOME
  node scripts/sync-skills.mjs --assets         生成 cli/assets/ 快照
  node scripts/sync-skills.mjs --assets --check 校验快照与 skills/ 一致

提示：本机安装已统一收口到 CLI，请使用 \`sk install --global\`。`;

class UsageError extends Error {}

function parseMode(argv) {
  const flags = [...new Set(argv)];

  if (flags.includes("--help") || flags.includes("-h")) {
    if (flags.length !== 1) {
      throw new UsageError("--help 不能与其他参数同时使用");
    }
    return "help";
  }
  if (flags.some((flag) => !flag.startsWith("--"))) {
    throw new UsageError(`不支持的参数：${argv.join(" ")}`);
  }

  const removed = flags.filter(
    (flag) => flag === "--install" || flag === "--force" || flag === "--sync",
  );
  if (removed.length > 0) {
    throw new UsageError(
      `已移除 ${removed.join(" ")} 参数；本机安装请改用 \`sk install --global\``,
    );
  }

  const has = (flag) => flags.includes(flag);
  const count = flags.length;

  if (count === 0) {
    return "sync";
  }
  if (count === 1 && has("--check")) {
    return "check";
  }
  if (count === 1 && has("--assets")) {
    return "assets";
  }
  if (count === 2 && has("--assets") && has("--check")) {
    return "assets-check";
  }

  throw new UsageError(`不支持的参数组合：${argv.join(" ")}`);
}

async function main() {
  const mode = parseMode(process.argv.slice(2));

  switch (mode) {
    case "help":
      console.log(USAGE);
      return;
    case "assets": {
      const manifest = await writeAssets(ROOT);
      console.log(`已生成 CLI 快照：${manifest.skills.length} 个 Skill（commit ${manifest.commit}）`);
      return;
    }
    case "assets-check": {
      const result = await checkAssets(ROOT);
      if (!result.ok) {
        for (const error of result.errors) {
          console.error(`- ${error}`);
        }
        throw new Error("CLI 快照与 skills/ 不一致，请运行：node scripts/sync-skills.mjs --assets");
      }
      console.log("CLI 快照校验通过：与 skills/ 一致");
      return;
    }
    case "check":
      await syncSources(ROOT, { check: true });
      return;
    case "sync":
      await syncSources(ROOT, { check: false });
      return;
    default:
      throw new UsageError(`未知模式：${mode}`);
  }
}

main().catch((error) => {
  if (error instanceof UsageError) {
    console.error(`用法错误：${error.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
