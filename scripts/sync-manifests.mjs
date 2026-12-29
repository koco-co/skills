#!/usr/bin/env node
// 根据 skills/ 目录扫描结果生成或校验 Plugin 清单中的 skills 与 keywords 字段。
//
// 用法：
//   node scripts/sync-manifests.mjs          # 更新 plugin.json 与 .claude-plugin/plugin.json
//   node scripts/sync-manifests.mjs --check  # 仅校验是否一致（不写盘）

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkManifests, writeManifests } from "./lib/manifests.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const USAGE = `用法：
  node scripts/sync-manifests.mjs          按 skills/ 更新 Plugin 清单
  node scripts/sync-manifests.mjs --check  仅校验 Plugin 清单与 skills/ 一致`;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    if (args.length !== 1) {
      console.error(`用法错误：--help 不能与其他参数同时使用\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    console.log(USAGE);
    return;
  }

  if (args.length === 1 && args[0] === "--check") {
    const result = await checkManifests(ROOT);
    if (!result.ok) {
      for (const error of result.errors) {
        console.error(`- ${error}`);
      }
      throw new Error("Plugin 清单已过期，请运行：node scripts/sync-manifests.mjs");
    }
    console.log("Plugin 清单校验通过：skills 与 keywords 均与 skills/ 一致");
    return;
  }

  if (args.length === 0) {
    const result = await writeManifests(ROOT);
    console.log(
      `已更新 Plugin 清单：${result.publicGroups.length} 个公开分组，${result.publicSkillNames.length} 个公开 Skill`,
    );
    return;
  }

  console.error(`用法错误：不支持的参数：${args.join(" ")}\n\n${USAGE}`);
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
