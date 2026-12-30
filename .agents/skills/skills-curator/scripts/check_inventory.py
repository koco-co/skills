#!/usr/bin/env python3
"""只读检查：受跟踪的 Skill 是否出现在各收录清单里。有遗漏时退出码为 1。"""
import json
import re
import subprocess
import sys
from pathlib import Path

root = Path(subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
files = subprocess.check_output(["git", "ls-files", "skills"], cwd=root, text=True).splitlines()
skills = [p.split("/")[1:3] for p in files
          if re.fullmatch(r"skills/[^/]+/[^/]+/SKILL\.md", p) and not p.startswith("skills/private/")]
names = [n for _, n in skills]


def read(rel):
    return (root / rel).read_text(encoding="utf-8")


def read_json(rel):
    try:
        return json.loads(read(rel))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"无法解析 {rel}：{exc}", file=sys.stderr)
        sys.exit(1)


problems = []
for rel in ("README.md", "README.zh-CN.md", "skills/README.md"):
    text = read(rel)
    for n in names:
        if not re.search(rf"(?<![\w-]){re.escape(n)}(?![\w-])", text):
            problems.append(f"{rel} 缺少 {n}")
for rel in ("plugin.json", ".claude-plugin/plugin.json"):
    keywords = set(read_json(rel).get("keywords", []))
    problems += [f"{rel} keywords 缺少 {n}" for n in names if n not in keywords]
sources = read_json("sources.json")
notices = read("THIRD_PARTY_NOTICES.md")
for key, entry in sources.items():
    target = f"skills/{entry['group']}/{key}" if "group" in entry else f"skills/{key}"
    if not (root / target).is_dir():
        problems.append(f"sources.json 的 {key} 没有对应目录 {target}")
    if key not in notices:
        problems.append(f"THIRD_PARTY_NOTICES.md 缺少 {key}")

print(f"受跟踪 Skill：{len(names)} 个")
print("\n".join(problems) if problems else "未发现遗漏")
sys.exit(1 if problems else 0)
