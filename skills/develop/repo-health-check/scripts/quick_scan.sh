#!/usr/bin/env bash
# quick_scan.sh — 仓库体检候选线索粗筛（只读，不修改任何文件）
#
# 用法：bash quick_scan.sh [仓库或子目录] [每节最多条数，默认 30]
# 输出是"线索"而不是"结论"：存在误报，也不覆盖所有维度，需人工复核后再进清单。
# 安全约定：疑似密钥一律只输出「文件:行号」与类型，绝不输出匹配内容。

ROOT="${1:-.}"
LIMIT="${2:-30}"

cd "$ROOT" 2>/dev/null || { echo "无法进入目录: $ROOT" >&2; exit 1; }

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "【提示】当前目录不是 Git 仓库，本脚本依赖 git ls-files / git grep，无法继续。" >&2
  echo "        可手工用 grep -rIn 做等价检索。" >&2
  exit 2
fi

# 统一排除：锁文件、压缩产物、快照、第三方与常见构建/缓存目录
EXCL=(
  ':(exclude)*.lock' ':(exclude)package-lock.json' ':(exclude)pnpm-lock.yaml'
  ':(exclude)yarn.lock' ':(exclude)go.sum' ':(exclude)Cargo.lock' ':(exclude)poetry.lock'
  ':(exclude)*.min.js' ':(exclude)*.min.mjs' ':(exclude)*.min.css'
  ':(exclude)*.bundle.js' ':(exclude)*.map' ':(exclude)*.snap'
  ':(glob,exclude)**/node_modules/**' ':(glob,exclude)**/vendor/**'
  ':(glob,exclude)**/dist/**' ':(glob,exclude)**/build/**'
  ':(glob,exclude)**/.next/**' ':(glob,exclude)**/.nuxt/**'
  ':(glob,exclude)**/coverage/**' ':(glob,exclude)**/target/**'
  ':(glob,exclude)**/__pycache__/**' ':(glob,exclude)**/.venv/**'
  ':(glob,exclude)**/out/**'
)

# 额外排除 vendored / 上游同步目录：SCAN_EXCLUDE="third_party skills/upstream"
for d in ${SCAN_EXCLUDE:-}; do EXCL+=(":(exclude)$d"); done

DOC_EXCL=(
  ':(exclude)*.md' ':(exclude)*.mdx' ':(exclude)*.rst' ':(exclude)*.txt'
)

CODE_EXT=(
  ':(glob)**/*.js' ':(glob)**/*.mjs' ':(glob)**/*.cjs' ':(glob)**/*.jsx'
  ':(glob)**/*.ts' ':(glob)**/*.mts' ':(glob)**/*.cts' ':(glob)**/*.tsx'
  ':(glob)**/*.vue' ':(glob)**/*.svelte'
  ':(glob)**/*.py' ':(glob)**/*.go' ':(glob)**/*.rs'
  ':(glob)**/*.java' ':(glob)**/*.kt' ':(glob)**/*.scala'
  ':(glob)**/*.swift' ':(glob)**/*.dart' ':(glob)**/*.cs'
  ':(glob)**/*.rb' ':(glob)**/*.php'
  ':(glob)**/*.c' ':(glob)**/*.cc' ':(glob)**/*.cpp' ':(glob)**/*.h'
  ':(glob)**/*.sh' ':(glob)**/*.bash' ':(glob)**/*.zsh'
)

section() { printf '\n=== %s ===\n' "$1"; }

# 按字符截断单行，避免多字节 UTF-8 被截半
trim_lines() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import sys
for line in sys.stdin:
    line = line.rstrip("\r\n")
    print(line[:200] + "…" if len(line) > 200 else line)
'
  else
    cut -c1-200
  fi
}

# 在已追踪文件中检索，输出 文件:行号:内容（截断），限制条数并显示总数
scan() {
  local title="$1" pattern="$2"; shift 2
  local out total
  out=$(git grep -InE -e "$pattern" -- . "$@" "${EXCL[@]}" 2>/dev/null)
  total=$(printf '%s' "$out" | grep -c . || true)
  section "${title}（共 ${total} 处）"
  [ "$total" -gt 0 ] && printf '%s\n' "$out" | head -n "$LIMIT" | trim_lines
  [ "$total" -gt "$LIMIT" ] && echo "... 其余 $((total - LIMIT)) 处省略"
  return 0
}

# 只在指定路径内检索（scan 固定带 "."，无法用来限定范围）
scan_in() {
  local title="$1" pattern="$2"; shift 2
  local out total
  out=$(git grep -InE -e "$pattern" -- "$@" 2>/dev/null)
  total=$(printf '%s' "$out" | grep -c . || true)
  section "${title}（共 ${total} 处）"
  [ "$total" -gt 0 ] && printf '%s\n' "$out" | head -n "$LIMIT" | trim_lines
  return 0
}

# 仅在代码类文件中检索（排除 Markdown/纯文本说明，减少文档示例误报）
scan_code() {
  local title="$1" pattern="$2"; shift 2
  scan "$title" "$pattern" "${DOC_EXCL[@]}" "$@"
}

# 同上，但只输出「文件:行号」，不输出内容（用于敏感项）
scan_masked() {
  local title="$1" pattern="$2"; shift 2
  local out total
  out=$(git grep -InE -e "$pattern" -- . "$@" "${EXCL[@]}" 2>/dev/null | cut -d: -f1,2)
  total=$(printf '%s' "$out" | grep -c . || true)
  echo "[${title}] 共 ${total} 处"
  [ "$total" -gt 0 ] && printf '%s\n' "$out" | head -n "$LIMIT" | sed 's/^/    /'
  return 0
}

# ---------------------------------------------------------------- 0 概览
section "概览"
echo "分支: $(git branch --show-current 2>/dev/null)"
dirty=$(git status --short -- . 2>/dev/null | wc -l | tr -d ' ')
echo "未提交改动: ${dirty} 个文件"
[ "$dirty" -gt 0 ] && git status --short -- . | head -n 15
tracked_count=$(git ls-files | wc -l | tr -d ' ')
echo "已追踪文件数: ${tracked_count}"
echo "按扩展名统计(前 8):"
git ls-files | sed -n 's/.*\.\([A-Za-z0-9]\{1,6\}\)$/\1/p' | sort | uniq -c | sort -rn | head -n 8 | sed 's/^/    /'
echo "项目清单与文档:"
for f in AGENTS.md CLAUDE.md README.md CONTRIBUTING.md package.json pyproject.toml requirements.txt go.mod Cargo.toml pom.xml build.gradle Makefile Dockerfile .env.example .gitignore .editorconfig; do
  git ls-files --error-unmatch "$f" >/dev/null 2>&1 && echo "    ✓ $f"
done
echo "多语言/Locale 相关路径(前 10):"
git ls-files | grep -Ei '(^|/)(locales?|i18n|lang|translations?)/' | head -n 10 | sed 's/^/    /'
echo "monorepo 子包清单(前 10):"
git ls-files | grep -E '(^|/)(package\.json|pyproject\.toml|go\.mod|Cargo\.toml)$' | grep -v '^[^/]*$' | head -n 10 | sed 's/^/    /'

# ---------------------------------------------------------------- 规范与社区文件
section "项目规范与代理指令文件（含子目录）"
git ls-files | grep -Ei '(^|/)(AGENTS|CLAUDE|GEMINI|CONTRIBUTING)\.md$|(^|/)\.(claude|agents|cursor|clinerules|windsurf)/|(^|/)\.(cursorrules|windsurfrules|clinerules|editorconfig)$|(^|/)\.github/(copilot-instructions\.md|instructions/)' | head -n "$LIMIT"

section "GitHub 社区文件（按仓库根或 .github/ 查找）"
for f in README LICENSE CONTRIBUTING CODE_OF_CONDUCT SECURITY CHANGELOG CODEOWNERS PULL_REQUEST_TEMPLATE ISSUE_TEMPLATE; do
  hit=$(git ls-files | grep -Ei "^(\.github/|docs/)?${f}([./]|$)" | head -n 1)
  echo "    ${f}: ${hit:-未找到}"
done

# ---------------------------------------------------------------- 完整性与测试
scan_code "疑似未实现 / 半成品" 'NotImplementedError|unimplemented!\(|todo!\(|[Nn]ot[ _-]?(yet[ _-])?[Ii]mplemented|敬请期待|待实现|暂未实现|[Cc]oming [Ss]oon' ':(exclude)*.json' ':(exclude)*.csv'
scan "合并冲突标记" '^(<<<<<<<|>>>>>>>) '

section "测试概况（按文件名粗略统计，不代表覆盖率）"
test_re='(^|/)(tests?|__tests__|spec)/|[._-](test|spec)\.[a-z]+$|(^|/)test_[^/]*\.py$|_test\.(go|py)$'
all_code=$(git ls-files -- "${CODE_EXT[@]}" "${EXCL[@]}")
echo "    测试文件: $(printf '%s\n' "$all_code" | grep -Ec "$test_re")"
echo "    其他代码文件: $(printf '%s\n' "$all_code" | grep -Ev "$test_re" | grep -c .)"

section "超过 500 行的代码文件（架构与拆分线索）"
printf '%s\n' "$all_code" | while IFS= read -r f; do
  [ -f "$f" ] && n=$(wc -l < "$f") && [ "$n" -gt 500 ] && printf '    %s 行  %s\n' "$((n))" "$f"
done | sort -rn | head -n "$LIMIT"

# ---------------------------------------------------------------- 调试与残留
scan_code "临时调试语句" 'console\.(log|debug)\(|(^|[^A-Za-z_])debugger[;[:space:]]*$|pdb\.set_trace\(|(^|[^A-Za-z_.])breakpoint\(\)|dbg!\(|binding\.pry'

section "疑似被注释掉的大段代码（连续 ≥5 行）"
if [ -n "$(git ls-files -- "${CODE_EXT[@]}" "${EXCL[@]}" 2>/dev/null | head -n 1)" ]; then
  git ls-files -z -- "${CODE_EXT[@]}" "${EXCL[@]}" 2>/dev/null | xargs -0 awk '
  function flush(){ if (run >= 5) printf "%s:%d-%d（%d 行）\n", pf, start, last, run; run = 0 }
  FNR == 1 { flush(); pf = FILENAME }
  {
    if ($0 ~ /^[[:space:]]*(\/\/|#)[[:space:]]*.*[;{}()][[:space:]]*$/) { if (run == 0) start = FNR; run++; last = FNR }
    else flush()
  }
  END { flush() }
  ' 2>/dev/null | head -n "$LIMIT"
fi

section "被追踪但命中 .gitignore 规则的文件"
git ls-files -ci --exclude-standard | head -n "$LIMIT"

section "疑似误提交的产物/临时文件/个人配置"
git ls-files | grep -Ei '\.(log|tmp|bak|orig|rej|swp)$|\.DS_Store$|(^|/)(dist|build|coverage|\.next|\.nuxt|__pycache__|node_modules|\.idea|\.vscode)/|screen ?shot|截图|截屏' | head -n "$LIMIT"

section "被追踪的 .env 类文件（.example/.sample/.template 除外）"
git ls-files | grep -E '(^|/)\.env($|\.)' | grep -Ev '\.(example|sample|template|dist)$' | head -n "$LIMIT"

section "大文件（已追踪，> 500KB）"
if [ "$tracked_count" -gt 0 ]; then
  git ls-files -z | xargs -0 wc -c 2>/dev/null | awk '
    $2 == "total" && NF == 2 { next }
    $1 > 512000 {
      size = $1
      sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "")
      printf "%.0fKB\t%s\n", size/1024, $0
    }
  ' | sort -rn | head -n "$LIMIT"
fi

# ---------------------------------------------------------------- 健壮性
scan_code "空 catch / 吞错（单行形态；多行形态需人工补查）" 'catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*\}|\.catch\([[:space:]]*(\([[:space:]]*[A-Za-z_]*[[:space:]]*\)|[A-Za-z_]+)[[:space:]]*=>[[:space:]]*\{[[:space:]]*\}[[:space:]]*\)|except[^:]*:[[:space:]]*pass[[:space:]]*$'
scan_code "非空静默吞错（catch 直接返回空值；需核对是否有意降级）" '\.catch\([^)]*\)?[[:space:]]*=>[[:space:]]*(null|undefined|false|\[\]|\(\{\}\))[[:space:]]*\)|catch[[:space:]]*(\([^)]*\))?[[:space:]]*\{[[:space:]]*return([[:space:]]+(null|undefined|false|\[\]|\{\}))?;?[[:space:]]*\}|except[^:]*:[[:space:]]*(pass|return([[:space:]]+(None|False|\[\]|\{\}))?)[[:space:]]*$'

section "Python 多行 except 后直接 pass / 返回空值"
git ls-files -z -- ':(glob)**/*.py' "${EXCL[@]}" 2>/dev/null | xargs -0 awk '
  FNR == 1 { pending = 0 }
  pending { if ($0 ~ /^[[:space:]]*(pass|return([[:space:]]+(None|False|\[\]|\{\}))?)[[:space:]]*(#.*)?$/) printf "%s:%d\n", FILENAME, FNR; pending = 0 }
  /^[[:space:]]*except[^:]*:[[:space:]]*(#.*)?$/ { pending = 1 }
' 2>/dev/null | head -n "$LIMIT"

scan_code "JSON.parse / json.loads 调用（逐一核对是否有保护）" 'JSON\.parse\(|json\.loads\('

# ---------------------------------------------------------------- TODO
scan "TODO / FIXME / HACK / XXX" '(^|[^A-Za-z0-9_])(TODO|FIXME|HACK|XXX)([:：(\[[[:space:]]|$)'

# ---------------------------------------------------------------- 安全（脱敏）
section "疑似密钥/敏感信息（仅输出位置，不输出内容）"
scan_masked "私钥块" '-----BEGIN ((RSA|EC|DSA|OPENSSH|PGP) )?PRIVATE KEY'
scan_masked "AWS Access Key" 'AKIA[0-9A-Z]{16}'
scan_masked "GitHub Token" 'gh[pousr]_[A-Za-z0-9]{36,}'
scan_masked "sk- 风格 Key" 'sk-[A-Za-z0-9_-]{20,}'
scan_masked "硬编码 key/secret/token/password 赋值" "([Aa][Pp][Ii][_-]?[Kk][Ee][Yy]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Tt][Oo][Kk][Ee][Nn]|[Pp][Aa][Ss][Ss]([Ww][Oo][Rr][Dd]|[Ww][Dd]))[\"']?[[:space:]]*[:=][[:space:]]*[\"'][^\"'[:space:]]{8,}[\"']"
scan_masked "带口令的连接串" '[a-zA-Z][a-zA-Z0-9+.-]*://[^/[:space:]:@]+:[^/[:space:]@]+@'

scan "本机绝对路径" '/Users/[A-Za-z0-9._-]+/|/home/[a-z_][a-z0-9_-]*/|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\'

# ---------------------------------------------------------------- CI、指令文件与历史体积
scan_in "Actions 注入线索（不受信上下文，核对是否进入 run/script）" '\$\{\{[[:space:]]*(github\.event\.|github\.head_ref)' ':(glob).github/workflows/**'
scan_in "pull_request_target / workflow_run 触发器" '(^|[^A-Za-z_])(pull_request_target|workflow_run)([^A-Za-z_]|$)' ':(glob).github/workflows/**'
scan_in "Action 未固定到完整 SHA" 'uses:[[:space:]]*[^./][^@[:space:]]*@([^0-9a-f]|[0-9a-f]{0,39}([^0-9a-f]|$))' ':(glob).github/**/*.yml' ':(glob).github/**/*.yaml'

section "代理指令文件行数（超过 200 行标 !）"
git ls-files | grep -Ei '(^|/)(AGENTS|CLAUDE|GEMINI)\.md$|copilot-instructions\.md$|\.instructions\.md$|(^|/)\.cursorrules$|(^|/)\.cursor/rules/' | while IFS= read -r f; do
  [ -f "$f" ] || continue
  n=$(($(wc -l < "$f")))
  mark=" "; [ "$n" -gt 200 ] && mark="!"
  printf '  %s %5d  %s\n' "$mark" "$n" "$f"
done

section "Git 对象库体积"
git count-objects -vH | grep -E '^(size|size-pack):'
[ "$(git rev-parse --is-shallow-repository 2>/dev/null)" = "true" ] && echo "浅克隆：历史类结论无效"

# ---------------------------------------------------------------- 补充
scan_code "类型/Lint 压制" '@ts-ignore|@ts-nocheck|eslint-disable|#[[:space:]]*noqa|#[[:space:]]*type:[[:space:]]*ignore|#!?\[allow\('
scan_code "被跳过/独占的测试（.only 尤其危险）" '\.(skip|only)\(|(^|[^A-Za-z_])(xit|xdescribe|fit|fdescribe)\(|@pytest\.mark\.skip|t\.Skip\('

echo
echo "—— 粗筛结束。以上均为线索，请人工复核；未覆盖：规范与文档内容质量、风格一致性、架构、测试质量、重复逻辑、死代码引用分析、文案、Locale 键对比。"
