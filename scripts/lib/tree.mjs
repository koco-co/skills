// Skill 目录树的读取、比较与镜像写入。
// 底层实现复用 cli/src/shared/tree.js，避免 CLI 与脚本维护两套实现。

export {
  IGNORED_METADATA_NAMES,
  isIgnoredMetadata,
  normalizeMode,
  readTree,
  treeMatches,
  writeTree,
} from "../../cli/src/shared/tree.js";
