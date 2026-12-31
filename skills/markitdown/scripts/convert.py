#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10,<3.15"
# dependencies = ["markitdown[pdf,docx,pptx,xlsx,xls,outlook]"]
# ///
"""批量把本地非 Markdown 文档转成 .md。只读本地文件，不调用云服务。

退出码：0 全部正常；1 有转换失败；3 有结果疑似为空或已跳过（需人工处理）。
"""
import argparse
import sys
import zipfile
from collections import Counter
from pathlib import Path

SUPPORTED = {".pdf", ".docx", ".pptx", ".xlsx", ".xls", ".msg", ".epub",
             ".html", ".htm", ".csv", ".json", ".xml", ".ipynb", ".zip"}


def collect(inputs):
    """返回 [(源文件, 相对路径)]；目录递归扫描，隐藏文件与 Office 锁文件忽略。"""
    found = {}
    for raw in inputs:
        p = Path(raw).expanduser()
        if p.is_dir():
            for f in sorted(p.rglob("*")):
                rel = f.relative_to(p)
                if (f.is_file() and f.suffix.lower() in SUPPORTED
                        and not any(x.startswith((".", "~$")) for x in rel.parts)):
                    found.setdefault(f.resolve(), rel)
        else:
            found.setdefault(p.resolve(), Path(p.name))
    return list(found.items())


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("inputs", nargs="+", help="文件或目录")
    ap.add_argument("-o", "--out-dir", help="输出目录（默认写在源文件旁）")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的 .md")
    args = ap.parse_args()

    files = collect(args.inputs)
    if not files:
        print("没有找到可转换的文件", file=sys.stderr)
        return 1

    def target(src, rel):
        return (Path(args.out_dir) / rel) if args.out_dir else src

    # a.pdf 与 a.docx 同时存在时，保留原扩展名，避免互相覆盖
    stems = Counter(str(target(s, r).with_suffix(".md")).lower() for s, r in files)

    try:
        from markitdown import MarkItDown
    except ImportError:
        print(
            "缺少 markitdown 依赖，请使用 `uv run convert.py ...` 或先安装："
            "pip install 'markitdown[pdf,docx,pptx,xlsx,xls,outlook]'",
            file=sys.stderr,
        )
        return 1
    md = MarkItDown(enable_plugins=False)
    failed = attention = 0
    for src, rel in files:
        t = target(src, rel)
        out = t.with_suffix(".md")
        if stems[str(out).lower()] > 1:
            out = t.with_name(t.name + ".md")
        if src.suffix.lower() in {".md", ".markdown"}:
            print(f"SKIP  {src}  已是 Markdown，直接读取")
            continue
        if out.exists() and not args.force:
            print(f"SKIP  {src}  目标已存在：{out}（需覆盖请加 --force）")
            attention += 1
            continue
        if src.suffix.lower() in {".docx", ".pptx", ".xlsx", ".epub"} and src.is_file() \
                and not zipfile.is_zipfile(src):
            # MarkItDown 会把这类坏文件当纯文本“成功”转换
            print(f"FAIL  {src}  文件损坏、加密或扩展名与内容不符")
            failed += 1
            continue
        try:
            text = md.convert_local(src).markdown
        except Exception as e:  # 单个文件失败不影响其余
            print(f"FAIL  {src}  {type(e).__name__}: {str(e).strip()[:300]}")
            failed += 1
            continue
        n = len("".join(text.split()))
        if n == 0:
            print(f"EMPTY {src}  没有提取到文字（扫描件或纯图片？），未写文件")
            attention += 1
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
        flag = "OK   "
        if src.suffix.lower() == ".pdf" and n < 100:
            flag, attention = "CHECK", attention + 1
        print(f"{flag} {src} -> {out}  ({n} 字符)")
    return 1 if failed else 3 if attention else 0


if __name__ == "__main__":
    sys.exit(main())
