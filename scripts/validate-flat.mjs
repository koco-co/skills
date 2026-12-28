#!/usr/bin/env node
// 校验扁平插件产物：与仓库跟踪内容逐文件一致、一层 Skill 结构、许可齐全、无私有/环境/缓存文件。
//
// 用法：node scripts/validate-flat.mjs <产物目录>

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFlatArtifact } from "./lib/flat.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0].startsWith("-")) {
    console.error("用法：node scripts/validate-flat.mjs <产物目录>");
    process.exitCode = 2;
    return;
  }

  const { ok, errors, skillCount, fileCount } = await checkFlatArtifact(
    ROOT,
    resolve(args[0]),
  );
  if (!ok) {
    console.error("扁平插件产物校验失败：");
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(`扁平插件产物校验通过：${skillCount} 个 Skill，${fileCount} 个文件`);
}

main().catch((error) => {
  console.error(`错误：${error.message}`);
  process.exitCode = 1;
});
