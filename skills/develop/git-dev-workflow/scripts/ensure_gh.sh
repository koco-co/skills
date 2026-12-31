#!/usr/bin/env bash
# ensure_gh.sh — 确保 gh 版本满足 --attach / --parent（>= 2.99.0）；不满足则尝试静默升级。
#
# 用法：bash ensure_gh.sh
# 环境变量：
#   MIN_GH_VERSION   最低版本，默认 2.99.0
#   SKIP_GH_UPGRADE=1  只检查版本，不安装、不升级
#   DRY_RUN=1        只打印将要执行的升级命令，不真正执行（测试用）
#
# 输出约定：
#   stdout 只输出 KEY=VALUE（便于解析）：
#     GH_VERSION=<当前版本，缺失时为空>
#     GH_UPGRADED=<旧版本>-><新版本>        仅在发生升级/安装时输出
#     ATTACH_SUPPORTED=1|0                   版本是否满足 --attach / --parent
#     HOST=<origin 远端主机名>               无远端时为空
#     HOST_IS_GITHUB_COM=1|0                 非 github.com（如 GitHub Enterprise Server）时 --attach 可能不被支持
#   stderr 输出人类可读日志。
# 退出码：0 版本满足；1 无法升级到满足版本（已尝试）；2 未安装 gh 且无法安装
#
# 设计原则：只用用户态可非交互完成的方式；需要 root 时只尝试 `sudo -n`（免密），
# 不会弹出密码提示；做不到就如实退出，由调用方降级处理。

MIN="${MIN_GH_VERSION:-2.99.0}"
DRY="${DRY_RUN:-0}"

log() { printf '[ensure_gh] %s\n' "$*" >&2; }
have() { command -v "$1" >/dev/null 2>&1; }

gh_version() {
  have gh || return 0
  gh --version 2>/dev/null | head -n1 | sed -nE 's/^gh version ([0-9]+\.[0-9]+\.[0-9]+).*/\1/p'
}

# ver_ge A B：A >= B（优先 sort -V，缺失时回退到 awk 分段数值比较）
ver_ge() {
  if printf '1.0\n2.0\n' | sort -V >/dev/null 2>&1; then
    [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]
  else
    awk -v a="$1" -v b="$2" 'BEGIN {
      na = split(a, xa, "."); nb = split(b, xb, ".")
      n = (na > nb ? na : nb)
      for (i = 1; i <= n; i++) {
        va = (i <= na ? xa[i] + 0 : 0)
        vb = (i <= nb ? xb[i] + 0 : 0)
        if (va > vb) exit 0
        if (va < vb) exit 1
      }
      exit 0
    }'
  fi
}

run() {
  if [ "$DRY" = "1" ]; then log "DRY_RUN: $*"; return 0; fi
  log "执行: $*"
  "$@" >&2
}

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if have sudo; then SUDO="sudo -n"; else SUDO="__none__"; fi
fi
run_root() {
  if [ "$SUDO" = "__none__" ]; then log "需要 root 权限但没有 sudo，跳过: $*"; return 1; fi
  # shellcheck disable=SC2086
  run $SUDO "$@"
}

# 判断 gh 当前由哪个包管理器管理（粗略，靠路径）
detect_manager() {
  local p
  p="$(command -v gh 2>/dev/null || true)"
  case "$p" in
    */homebrew/*|*/Cellar/*|*/linuxbrew/*) echo brew; return ;;
    *scoop*) echo scoop; return ;;
    *WindowsApps*|*winget*) echo winget; return ;;
  esac
  for m in brew winget scoop apt-get dnf yum pacman apk choco; do have "$m" && { echo "$m"; return; }; done
  echo none
}

attempt_upgrade() {
  local mgr="$1" installed="$2"
  if [ -n "$installed" ]; then log "尝试通过 $mgr 升级 gh（$installed -> 目标 >= ${MIN}）"
  else log "尝试通过 $mgr 安装 gh（目标 >= ${MIN}）"; fi
  case "$mgr" in
    brew)
      if [ -n "$installed" ]; then run brew upgrade gh || run brew install gh
      else run brew install gh; fi ;;
    winget)
      if [ -n "$installed" ]; then
        run winget upgrade --id GitHub.cli -e --silent --accept-source-agreements --accept-package-agreements
      else
        run winget install --id GitHub.cli -e --silent --accept-source-agreements --accept-package-agreements
      fi ;;
    scoop)
      run scoop update && run scoop update gh || run scoop install gh ;;
    choco)
      run choco upgrade gh -y || run choco install gh -y ;;
    apt-get)
      run_root apt-get update -qq
      run_root apt-get install -y --only-upgrade gh || run_root apt-get install -y gh ;;
    dnf)    run_root dnf upgrade -y gh   || run_root dnf install -y gh ;;
    yum)    run_root yum update -y gh    || run_root yum install -y gh ;;
    pacman) run_root pacman -Sy --noconfirm github-cli ;;
    apk)    run_root apk add --upgrade github-cli ;;
    *)      log "未识别到可用的包管理器"; return 1 ;;
  esac
}

emit_host() {
  local url host
  url="$(git remote get-url origin 2>/dev/null || true)"
  host=""
  case "$url" in
    http://*|https://*) host="${url#*://}"; host="${host#*@}"; host="${host%%/*}"; host="${host%%:*}" ;;
    ssh://*)            host="${url#ssh://}"; host="${host#*@}"; host="${host%%/*}"; host="${host%%:*}" ;;
    *@*:*)              host="${url#*@}"; host="${host%%:*}" ;;
  esac
  echo "HOST=$host"
  if [ "$host" = "github.com" ]; then echo "HOST_IS_GITHUB_COM=1"; else echo "HOST_IS_GITHUB_COM=0"; fi
}

old="$(gh_version)"

if [ -n "$old" ] && ver_ge "$old" "$MIN"; then
  log "gh $old 满足要求（>= ${MIN}）"
  echo "GH_VERSION=$old"; echo "ATTACH_SUPPORTED=1"; emit_host
  exit 0
fi

if [ -z "$old" ]; then log "未检测到 gh"; else log "gh $old 低于 ${MIN}，尝试升级"; fi

if [ "${SKIP_GH_UPGRADE:-0}" = "1" ]; then
  log "SKIP_GH_UPGRADE=1，跳过安装与升级"
  echo "GH_VERSION=$old"; echo "ATTACH_SUPPORTED=0"; emit_host
  if [ -z "$old" ]; then exit 2; fi
  exit 1
fi

mgr="$(detect_manager)"
attempt_upgrade "$mgr" "$old"
hash -r 2>/dev/null || true

# 包管理器刚装好时，二进制可能不在当前 PATH 上，补查常见位置
if ! have gh; then
  for d in /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin" "$HOME/scoop/shims" "/c/Program Files/GitHub CLI"; do
    [ -x "$d/gh" ] && PATH="$d:$PATH" && break
  done
fi

new="$(gh_version)"
if [ "$DRY" = "1" ]; then
  log "DRY_RUN 结束，未实际升级"
  echo "GH_VERSION=$old"; echo "ATTACH_SUPPORTED=0"; emit_host
  exit 1
fi

if [ -n "$new" ] && ver_ge "$new" "$MIN"; then
  log "已就绪：gh ${old:-（未安装）} -> $new"
  echo "GH_VERSION=$new"; echo "GH_UPGRADED=${old:-none}->$new"; echo "ATTACH_SUPPORTED=1"; emit_host
  exit 0
fi

echo "GH_VERSION=${new:-$old}"; echo "ATTACH_SUPPORTED=0"; emit_host
if [ -z "${new:-$old}" ]; then log "gh 未安装且自动安装失败"; exit 2; fi
log "自动升级未能达到 ${MIN}（当前 ${new:-$old}）。可能原因：需要 root 密码、包源版本偏旧。请调用方降级处理。"
exit 1
