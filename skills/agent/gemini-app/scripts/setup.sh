#!/usr/bin/env bash
# 把运行时复制到固定目录并编译 AX 助手。固定路径可避免 skill 更新后辅助功能授权失效。
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DEST="${GEMINI_APP_HOME:-$HOME/.local/share/gemini-app}"
LINK="$HOME/.local/bin/gemini-app-run"

[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || { echo "仅支持 Apple Silicon Mac" >&2; exit 1; }
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ]] || { echo "需要 macOS 15+" >&2; exit 1; }
[[ -d /Applications/Gemini.app ]] || { echo "未找到 /Applications/Gemini.app，请先安装并登录" >&2; exit 1; }
command -v swiftc >/dev/null || { echo "缺少 swiftc，请先运行 xcode-select --install" >&2; exit 1; }

python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo "需要 Python 3.9+" >&2; exit 1; }

mkdir -p "$DEST" "$(dirname "$LINK")"
# 只复制有变化的文件；助手只在源码更新时重编，避免无故让辅助功能授权失效
for f in gemini-app-run ax_helper.swift run_status.py mcp_server.py; do
  cmp -s "$SRC/$f" "$DEST/$f" || cp -f "$SRC/$f" "$DEST/$f"
done
chmod +x "$DEST/gemini-app-run"
if [[ ! -x "$DEST/gemini-ax-helper" || "$DEST/ax_helper.swift" -nt "$DEST/gemini-ax-helper" ]]; then
  swiftc -O -framework Cocoa -framework ApplicationServices "$DEST/ax_helper.swift" -o "$DEST/.helper.tmp"
  mv -f "$DEST/.helper.tmp" "$DEST/gemini-ax-helper"
fi

# 不覆盖别处安装（例如完整版 GeminiDock）的同名命令
if [[ -e "$LINK" || -L "$LINK" ]] && [[ "$(readlink "$LINK" || true)" != "$DEST/gemini-app-run" ]]; then
  echo "提示：$LINK 已存在，未覆盖。请直接使用 $DEST/gemini-app-run"
else
  ln -sfn "$DEST/gemini-app-run" "$LINK"
fi
echo "安装完成：$DEST"
echo "下一步：在「系统设置 → 隐私与安全性 → 辅助功能」授权终端/宿主应用和 $DEST/gemini-ax-helper"
