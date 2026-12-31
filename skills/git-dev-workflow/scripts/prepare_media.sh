#!/usr/bin/env bash
# prepare_media.sh — 上传前的媒体预处理：判断是否超限，必要时压缩；录屏一律转为 GIF。
#
# 背景：gh issue/pr 的 --attach 单文件上限为 10MB（图片、GIF；免费版视频同为 10MB）。
# 本脚本保证产出的文件能被 --attach 接受；原文件绝不会被修改。
#
# 用法：bash prepare_media.sh <输入文件> [输出目录]
#   输出目录默认为新建的临时目录（不在仓库内，避免污染工作区）。
#
# 环境变量（可选）：
#   MAX_BYTES      单文件上限，默认 10485760（10MB）
#   TARGET_RATIO   目标占上限的比例，默认 0.92（留余量，避免卡线被拒）
#   CLIP_START     录屏/GIF 截取起点（秒或 hh:mm:ss），默认从头
#   CLIP_SECONDS   录屏/GIF 截取时长（秒），默认整段
#
# 输出约定：
#   stdout：只输出最终可上传文件的绝对路径（一行）
#   stderr：人类可读日志
# 退出码：
#   0 成功（无需处理则原样返回原路径）  2 参数/文件错误  3 不支持的类型
#   4 压到最低档位仍超限                5 缺少所需工具

MAX_BYTES="${MAX_BYTES:-10485760}"
RATIO="${TARGET_RATIO:-0.92}"
TARGET=$(awk -v m="$MAX_BYTES" -v r="$RATIO" 'BEGIN{printf "%d", m*r}')

log() { printf '[prepare_media] %s\n' "$*" >&2; }
have() { command -v "$1" >/dev/null 2>&1; }
fsize() { wc -c < "$1" | tr -d ' '; }
human() { awk -v b="$1" 'BEGIN{printf "%.1fMB", b/1048576}'; }

in="$1"
[ -n "$in" ] && [ -f "$in" ] || { log "找不到输入文件: ${in:-<空>}"; exit 2; }
in="$(cd "$(dirname "$in")" && pwd)/$(basename "$in")"

created_out_dir=0
if [ -n "$2" ]; then
  out_dir="$2"
else
  out_dir="$(mktemp -d 2>/dev/null || mktemp -d -t prepmedia)"
  created_out_dir=1
fi
mkdir -p "$out_dir" || exit 2
out_dir="$(cd "$out_dir" && pwd)"
cleanup_on_fail() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ "$created_out_dir" -eq 1 ] && [ -n "$out_dir" ]; then
    rm -rf "$out_dir"
  fi
}
trap cleanup_on_fail EXIT

name="$(basename "$in")"
base="${name%.*}"
ext="$(printf '%s' "${name##*.}" | tr '[:upper:]' '[:lower:]')"
size="$(fsize "$in")"

case "$ext" in
  png|jpg|jpeg|webp)                       kind=image ;;
  svg)                                     kind=svg ;;
  gif)                                     kind=gif ;;
  mp4|mov|webm|m4v|mkv|avi|flv|wmv|mpeg|mpg) kind=video ;;
  *) log "不支持的类型 .${ext}（--attach 仅支持 PNG/JPEG/GIF/WebP/SVG/MP4/MOV/WebM）。非媒体文件请改为在正文中贴关键片段。"; exit 3 ;;
esac

# ---------------------------------------------------------------- 图片 / SVG
shrink_image() {
  local src="$1" dst="$2" scale
  local im=""
  if have magick; then im="magick"; elif have convert; then im="convert"; fi
  if [ -z "$im" ] && ! have ffmpeg; then log "缺少 ImageMagick 或 ffmpeg，无法压缩图片"; return 5; fi

  for scale in 100 85 70 55 40 30 20; do
    if [ -n "$im" ]; then
      case "$ext" in
        png)       $im "$src" -strip -define png:compression-level=9 -resize "${scale}%" "$dst" 2>/dev/null ;;
        jpg|jpeg)  $im "$src" -strip -sampling-factor 4:2:0 -quality 82 -resize "${scale}%" "$dst" 2>/dev/null ;;
        webp)      $im "$src" -strip -quality 80 -resize "${scale}%" "$dst" 2>/dev/null ;;
      esac
    else
      ffmpeg -y -loglevel error -i "$src" -vf "scale=trunc(iw*${scale}/100/2)*2:-2" "$dst" 2>/dev/null
    fi
    if [ -f "$dst" ] && [ "$(fsize "$dst")" -le "$TARGET" ]; then
      log "图片已压缩：缩放 ${scale}% → $(human "$(fsize "$dst")")"
      return 0
    fi
  done
  return 4
}

# ---------------------------------------------------------------- GIF（来自 GIF 或录屏）
# 档位：fps:最大宽度:调色板色数，逐级降低直到体积达标
LADDER="15:960:256 12:800:200 10:720:160 8:640:128 6:480:96 5:400:64 4:320:48"

to_gif() {
  local src="$1" dst="$2" step fps w colors pre=()
  have ffmpeg || { log "缺少 ffmpeg，无法生成/压缩 GIF"; return 5; }
  [ -n "$CLIP_START" ]   && pre+=(-ss "$CLIP_START")
  [ -n "$CLIP_SECONDS" ] && pre+=(-t "$CLIP_SECONDS")

  if have ffprobe && [ -z "$CLIP_SECONDS" ]; then
    local dur
    dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$src" 2>/dev/null | cut -d. -f1)
    [ -n "$dur" ] && [ "$dur" -gt 30 ] 2>/dev/null && \
      log "提示：素材时长约 ${dur}s，GIF 体积会很大，将自动逐级降低画质；建议用 CLIP_START/CLIP_SECONDS 截取关键片段（≤15s）。"
  fi

  for step in $LADDER; do
    fps="${step%%:*}"; w="${step#*:}"; w="${w%%:*}"; colors="${step##*:}"
    ffmpeg -y -loglevel error "${pre[@]}" -i "$src" \
      -vf "fps=${fps},scale='min(${w},iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=${colors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
      -loop 0 "$dst" 2>/dev/null
    if [ -f "$dst" ] && [ "$(fsize "$dst")" -le "$TARGET" ]; then
      log "GIF 已生成：${fps}fps / 宽≤${w}px / ${colors}色 → $(human "$(fsize "$dst")")"
      return 0
    fi
  done
  return 4
}

fail_oversize() {
  log "已压到最低档位仍超过 $(human "$MAX_BYTES")。建议：截取更短的关键片段，或改用 1–3 张关键截图代替录屏。"
  exit 4
}

case "$kind" in
  image)
    if [ "$size" -le "$MAX_BYTES" ]; then
      log "图片 $(human "$size") ≤ 上限，无需处理"; printf '%s\n' "$in"; exit 0
    fi
    log "图片 $(human "$size") 超过上限，开始压缩"
    dst="$out_dir/${base}.${ext}"; [ "$dst" = "$in" ] && dst="$out_dir/${base}.prep.${ext}"
    shrink_image "$in" "$dst"; rc=$?
    [ $rc -eq 0 ] && { printf '%s\n' "$dst"; exit 0; }
    [ $rc -eq 5 ] && exit 5
    fail_oversize ;;
  svg)
    if [ "$size" -le "$MAX_BYTES" ]; then log "SVG 无需处理"; printf '%s\n' "$in"; exit 0; fi
    log "SVG $(human "$size") 超过上限且无法无损压缩，建议先导出为 PNG 再处理。"; exit 4 ;;
  gif)
    if [ "$size" -le "$MAX_BYTES" ] && [ -z "$CLIP_START$CLIP_SECONDS" ]; then
      log "GIF $(human "$size") ≤ 上限，无需处理"; printf '%s\n' "$in"; exit 0
    fi
    log "GIF $(human "$size") 需要重新编码"
    dst="$out_dir/${base}.prep.gif"
    to_gif "$in" "$dst"; rc=$?
    [ $rc -eq 0 ] && { printf '%s\n' "$dst"; exit 0; }
    [ $rc -eq 5 ] && exit 5
    fail_oversize ;;
  video)
    log "录屏 $(human "$size")，统一转为 GIF"
    dst="$out_dir/${base}.gif"
    to_gif "$in" "$dst"; rc=$?
    [ $rc -eq 0 ] && { printf '%s\n' "$dst"; exit 0; }
    [ $rc -eq 5 ] && exit 5
    fail_oversize ;;
esac
