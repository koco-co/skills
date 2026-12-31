#!/usr/bin/env python3
"""TXT/EPUB 整理工具（仅用标准库）。子命令：inspect backup build sample polish verify"""
import argparse, datetime, html, json, os, posixpath, random, re, shutil, subprocess, sys, tempfile, zipfile
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree as ET

XML_EXT = (".xhtml", ".html", ".htm", ".opf", ".ncx", ".xml")
HTML_EXT = (".xhtml", ".html", ".htm")
BARE_AMP = re.compile(r'&(?![A-Za-z][A-Za-z0-9]*;|#\d+;|#x[0-9a-fA-F]+;)')
BLOCK = re.compile(r'(<(p|div)\b[^>]*(?<!/)>)((?:(?!<(?:p|div)\b).)*?)(</\2>)', re.S)
TOKEN = re.compile(r'(<[^>]*>)')
UNIT = re.compile(r'&(?:#\d+|#x[0-9a-fA-F]+|\w+);|.', re.S)
CJK = r'\u4e00-\u9fff'
CHAPTER = re.compile(r'^\s*(?:正文\s*)?第\s*([0-9零〇一二两三四五六七八九十百千万]+)\s*[章回节]\s*(.{0,40})$')
EXTRA = re.compile(r'^\s*(番外|序章|楔子|引子|终章|尾声|后记|大结局|完本感言)')

# ---------- 读取 ----------
def decode(data):
    if data[:2] in (b'\xff\xfe', b'\xfe\xff'):
        return data.decode('utf-16'), 'utf-16'
    for enc in ('utf-8-sig', 'gb18030', 'big5'):
        try:
            return data.decode(enc), enc
        except UnicodeDecodeError:
            pass
    return data.decode('gb18030', errors='replace'), 'gb18030(有损坏字节)'

def opf_info(zf):
    c = ET.fromstring(zf.read('META-INF/container.xml'))
    rootfile = c.find('.//{*}rootfile')
    opf = rootfile.get('full-path') if rootfile is not None else None
    if not opf:
        raise ValueError('EPUB 缺少有效的 META-INF/container.xml rootfile 声明')
    root = ET.fromstring(BARE_AMP.sub('&amp;', zf.read(opf).decode('utf-8-sig')))
    base = posixpath.dirname(opf)
    items = {i.get('id'): posixpath.normpath(posixpath.join(base, unquote(i.get('href'))))
             for i in root.findall('.//{*}manifest/{*}item')}
    spine = [i.get('idref') for i in root.findall('.//{*}spine/{*}itemref')]
    meta = lambda t: (root.findtext('.//{http://purl.org/dc/elements/1.1/}' + t) or '').strip()
    return {'items': items, 'spine': spine, 'title': meta('title'), 'author': meta('creator')}

def visible(s):
    s = re.sub(r'<(head|script|style)\b.*?</\1>', '', s, flags=re.S)
    s = re.sub(r'</(p|div|h\d|li)>|<br\s*/?>', '\n', s)
    return html.unescape(re.sub(r'<[^>]*>', '', s))

def read_lines(path):
    path = Path(path)
    if path.suffix.lower() == '.epub':
        with zipfile.ZipFile(path) as zf:
            info = opf_info(zf)
            text = '\n'.join(visible(zf.read(info['items'][i]).decode('utf-8', 'replace'))
                             for i in info['spine'] if i in info['items'])
        enc = 'utf-8'
    else:
        text, enc = decode(path.read_bytes())
        info = {}
    return [l.strip() for l in text.splitlines() if l.strip()], enc, info

def name_meta(path):
    stem = Path(path).stem
    t = re.search(r'《(.+?)》', stem)
    a = re.search(r'作者[：:\s]*([^\s（()）\[\]【】]+)', stem)
    return (t.group(1) if t else stem), (a.group(1) if a else '')

# ---------- 章节检查 ----------
def cn2int(s):
    if s.isdigit():
        return int(s)
    digit = {c: i for i, c in enumerate('零一二三四五六七八九')}
    digit.update({'〇': 0, '两': 2})
    unit = {'十': 10, '百': 100, '千': 1000}
    if not any(c in unit or c == '万' for c in s):
        return int(''.join(str(digit[c]) for c in s))
    total = part = num = 0
    for c in s:
        if c in digit:
            num = digit[c]
        elif c in unit:
            part += (num or 1) * unit[c]
            num = 0
        else:
            total += (part + num) * 10000
            part = num = 0
    return total + part + num

def norm_title(s):
    m = CHAPTER.match(s)
    s = m.group(2) if m else s
    s = re.sub(r'[（(【\[].*?(求|更|票|订阅).*?[）)】\]]', '', s)
    return re.sub(r'[\W_]+', '', s)

def inspect(a):
    lines, enc, info = read_lines(a.book)
    chapters = []  # (行号, 章号, 标题行)
    extras = []
    for i, l in enumerate(lines):
        m = CHAPTER.match(l)
        if m and len(l) <= 50:
            chapters.append((i, cn2int(m.group(1)), l))
        elif EXTRA.match(l) and len(l) <= 30:
            extras.append(l)
    gaps, dups, short = [], [], []
    prev, seen = 0, set()
    for k, (i, n, t) in enumerate(chapters):
        if n == 1 and prev > 1:  # 分卷后章号重新计数
            seen = set()
            prev = 0
        if n in seen:
            dups.append(t)
        elif n > prev + 1:
            gaps.append({'缺章号': f'{prev+1}-{n-1}' if n - prev > 2 else str(prev + 1), '位于': t + ' 之前'})
        seen.add(n)
        prev = max(prev, n)
        end = chapters[k + 1][0] if k + 1 < len(chapters) else len(lines)
        if sum(map(len, lines[i + 1:end])) < 300:
            short.append(t)
    title, author = name_meta(a.book)
    report = {
        '书名': info.get('title') or title, '作者': info.get('author') or author or '未知',
        '编码': enc, '总字数': sum(map(len, lines)), '章节数': len(chapters),
        '首章': chapters[0][2] if chapters else None,
        '末章': chapters[-1][2] if chapters else None,
        '章号断档': gaps, '重复章号': dups[:30], '过短章节(<300字)': short[:30],
        '番外等': extras[:20], '结尾原文': lines[-15:],
    }
    if a.reference:
        ref = [l for l in decode(Path(a.reference).read_bytes())[0].splitlines() if l.strip()]
        have = {norm_title(t) for _, _, t in chapters}
        missing = [r.strip() for r in ref if norm_title(r) and norm_title(r) not in have]
        report.update({'原版章节数': len(ref), '按标题未匹配数': len(missing), '按标题未匹配': missing[:200]})
    print(json.dumps(report, ensure_ascii=False, indent=2))

# ---------- 备份 / TXT 转换 ----------
def backup(a):
    root = Path(tempfile.gettempdir())
    d = root / 'ebook-backup' / datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    d.mkdir(parents=True)
    src = Path(a.book).resolve()
    shutil.copy2(src, d / src.name)
    target = src.with_suffix('.epub')
    if target != src and target.exists():  # 同名旧 epub 会被覆盖，一并备份
        shutil.copy2(target, d / target.name)
    print(d / src.name)

def build(a):
    src = Path(a.book).resolve()
    exe = a.kaf or shutil.which('kaf-cli')
    if not exe:
        sys.exit('找不到 kaf-cli，安装方法见 references/kaf-cli.md')
    title, author = name_meta(src)
    cover = a.cover or next((str(p) for p in (src.with_suffix('.jpg'), src.with_suffix('.png'),
                                              src.parent / 'cover.png') if p.exists()), 'none')
    if cover not in ('none', 'orly'):
        cover = str(Path(cover).resolve())
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp) / 'in.txt'
        work.write_text(decode(src.read_bytes())[0], encoding='utf-8')
        cmd = [str(Path(exe).resolve()), '-filename', str(work), '-format', 'epub', '-tips=false',
               '-cover', cover, '-bookname', title, '-author', a.author or author or '未知', '-out', 'out']
        if a.match:
            cmd += ['-match', a.match]
        try:
            r = subprocess.run(cmd, cwd=tmp, capture_output=True, text=True, timeout=300)
        except subprocess.TimeoutExpired:
            sys.exit('kaf-cli 转换超时（>300s）')
        print(r.stdout, r.stderr)
        out = Path(tmp) / 'out.epub'
        if r.returncode or not out.exists():
            sys.exit('kaf-cli 转换失败')
        shutil.move(str(out), src.with_suffix('.epub'))
    print('已生成：', src.with_suffix('.epub'))

# ---------- 抽样 ----------
def sample(a):
    lines = read_lines(a.book)[0]
    bad = re.compile(rf'\ufffd|\?{{3,}}|[{CJK}][,!?;:][{CJK}]|。。|，，|www\.|https?:')
    sus = [i for i, l in enumerate(lines)
           if bad.search(l) or l.count('“') != l.count('”')]
    rnd = random.Random(a.seed)
    pick = sorted(set(rnd.sample(range(len(lines)), min(a.n, len(lines))))
                  | set(rnd.sample(sus, min(a.n // 2, len(sus)))))
    print(f'# 共 {len(lines)} 段，可疑 {len(sus)} 段，本次抽 {len(pick)} 段')
    for i in pick:
        print(f'[{i}{" 可疑" if i in sus else ""}] {lines[i]}')

# ---------- 修改 EPUB ----------
# 引号识别沿用旧版 mark_dialogue_red.py
OPENERS, CLOSERS, STRAIGHT = '“「『', '”」』', '"'
QUOTES = OPENERS + CLOSERS + STRAIGHT
MATCH = {'”': '“', '」': '「', '』': '『', '"': '"'}

def quote_spans(text, carry):
    n, i, spans, stack, start = len(text), 0, [], [], None
    j = next((k for k, c in enumerate(text) if c in QUOTES), None)
    if j is not None and text[j] in CLOSERS + STRAIGHT:
        if carry or (j > 0 and text[j] != STRAIGHT):
            spans.append((0, j + 1))
            i = j + 1
        elif j == 0 and text[j] != STRAIGHT:  # 段首把闭引号当开引号用
            start, stack, i = 0, [MATCH[text[j]]], 1
    while i < n:
        c = text[i]
        if c == STRAIGHT and stack and c in stack:
            while stack.pop() != c:
                pass
        elif c in OPENERS or c == STRAIGHT:
            if not stack:
                start = i
            stack.append(c)
            i += 1
            continue
        elif c in CLOSERS and stack:
            if MATCH[c] in stack:
                while stack.pop() != MATCH[c]:
                    pass
            else:
                stack.pop()
        else:
            i += 1
            continue
        if not stack:
            spans.append((start, i + 1))
        i += 1
    if stack:
        spans.append((start, n))
    return spans, bool(stack)

def tidy(t):
    """只做低风险的标点修正，返回 (新文本, 处数)。"""
    total = 0
    for pat, rep in ((r'。{3,}', '……'), (rf'(?<=[{CJK}])\.{{3,}}', '……'),
                     (r'，{2,}', '，'), (r'(?<!。)。。(?!。)', '。')):
        t, k = re.subn(pat, rep, t)
        total += k
    for h, f in zip(',!?;:', '，！？；：'):
        t, k = re.subn(rf'(?<=[{CJK}”」])\{h}(?=[{CJK}“「]|$)' if h == '?' else
                       rf'(?<=[{CJK}”」]){h}(?=[{CJK}“「]|$)', f, t)
        total += k
    return t, total

def wrap(tokens, spans):
    pos, out = 0, []
    for k, tok in enumerate(tokens):
        if k % 2:  # 标签原样保留
            out.append(tok)
            continue
        buf, inside = [], False
        for u in UNIT.findall(tok):
            now = any(s <= pos < e for s, e in spans)
            if now != inside:
                buf.append('<span class="kaf-dialog">' if now else '</span>')
                inside = now
            buf.append(u)
            pos += 1
        if inside:
            buf.append('</span>')
        out.append(''.join(buf))
    return ''.join(out)

def polish(a):
    path = Path(a.book).resolve()
    fixes = []
    if a.fixes:
        try:
            fixes = json.loads(Path(a.fixes).read_text(encoding='utf-8'))
        except (OSError, json.JSONDecodeError) as e:
            sys.exit(f'无法读取修正文件 {a.fixes}：{e}')
        if not isinstance(fixes, list):
            sys.exit(f'修正文件 {a.fixes} 必须是 JSON 数组')
        for idx, item in enumerate(fixes):
            if not isinstance(item, dict) or not isinstance(item.get('find'), str) or not isinstance(item.get('replace'), str):
                sys.exit(f'修正文件 {a.fixes} 第 {idx + 1} 项格式无效：须为包含字符串 find 和 replace 的对象')
    hits = [0] * len(fixes)
    stat = {'对话标红': 0, '标点修正': 0, '错字修正': 0, '转义裸&': 0}
    with zipfile.ZipFile(path) as zf:
        if 'META-INF/encryption.xml' in zf.namelist() and b'xmlenc#aes' in zf.read('META-INF/encryption.xml'):
            sys.exit('EPUB 带 DRM 加密，不做处理')
        entries = [(i, zf.read(i.filename)) for i in zf.infolist()]
    # 先数命中次数：find 不唯一且未声明 all 的条目不应用
    pages = [d.decode('utf-8', 'replace') for i, d in entries if i.filename.lower().endswith(HTML_EXT)]
    texts = [t for p in pages for t in TOKEN.split(p)[::2]]
    usable = []
    for n, f in enumerate(fixes):
        c = sum(t.count(f['find']) for t in texts)
        if f['find'] and (c == 1 or (c and f.get('all'))):
            usable.append((n, f))
    new = []
    for info, data in entries:
        name = info.filename.lower()
        if name.endswith(XML_EXT):
            s, k = BARE_AMP.subn('&amp;', data.decode('utf-8-sig'))
            stat['转义裸&'] += k
            if name.endswith(HTML_EXT) and not name.endswith('nav.xhtml'):
                parts = TOKEN.split(s)
                skip = False
                for x, part in enumerate(parts):
                    if x % 2:
                        m = re.match(r'<(/?)(head|style|script|pre|code)\b', part)
                        if m and not part.endswith('/>'):
                            skip = not m.group(1)
                        continue
                    if skip:
                        continue
                    for n, f in usable:
                        c = part.count(f['find'])
                        hits[n] += c
                        stat['错字修正'] += c
                        part = part.replace(f['find'], html.escape(f['replace'], quote=False))
                    if not a.no_tidy:
                        part, k = tidy(part)
                        stat['标点修正'] += k
                    parts[x] = part
                s = ''.join(parts)
                if not a.no_red and 'class="kaf-dialog"' not in s and 'class="dialog"' not in s:
                    carry = [False]
                    def mark(m):
                        tokens = TOKEN.split(m.group(3))
                        plain = ''.join(html.unescape(u) if len(u) > 1 else u
                                        for t in tokens[::2] for u in UNIT.findall(t))
                        spans, open_ = quote_spans(plain, carry[0])
                        carry[0] = open_
                        stat['对话标红'] += len(spans)
                        return m.group(1) + wrap(tokens, spans) + m.group(4) if spans else m.group(0)
                    before = stat['对话标红']
                    s = BLOCK.sub(mark, s)
                    if stat['对话标红'] > before:
                        s = s.replace('</head>', '<style type="text/css">.kaf-dialog{color:#e60000}</style></head>', 1)
            data = s.encode('utf-8')
        new.append((info, data))
    fd, tmp = tempfile.mkstemp(suffix='.epub', dir=path.parent)
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, 'w') as out:
            new.sort(key=lambda x: x[0].filename != 'mimetype')
            for info, data in new:
                info.compress_type = zipfile.ZIP_STORED if info.filename == 'mimetype' else zipfile.ZIP_DEFLATED
                out.writestr(info, data)
        errors = check(tmp)
        if errors:
            sys.exit('修改结果未通过校验，原文件未动：\n' + '\n'.join(errors))
        shutil.copymode(path, tmp)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    stat['未应用的修正'] = [f for n, f in enumerate(fixes) if not hits[n]]
    print(json.dumps(stat, ensure_ascii=False, indent=2))

# ---------- 校验 ----------
def check(path):
    errors = []
    with zipfile.ZipFile(path) as zf:
        if zf.testzip():
            errors.append('ZIP 损坏')
        first = zf.infolist()[0]
        if first.filename != 'mimetype' or first.compress_type != zipfile.ZIP_STORED:
            errors.append('mimetype 未放在首位或被压缩')
        for n in zf.namelist():
            if n.lower().endswith(('.xhtml', '.opf', '.ncx')):
                try:
                    ET.fromstring(zf.read(n))
                except ET.ParseError as e:
                    errors.append(f'{n}: {e}')
        if not errors:
            info = opf_info(zf)
            errors += [f'清单文件缺失: {h}' for h in info['items'].values() if h not in zf.namelist()]
            errors += [f'spine 引用不存在: {i}' for i in info['spine'] if i not in info['items']]
    return errors

def verify(a):
    errors = check(a.book)
    result = {}
    if not errors:
        lines, _, info = read_lines(a.book)
        old_lines, _, old = read_lines(a.original)
        squash = lambda ls: len(re.sub(r'\s', '', ''.join(ls)))
        before, after = squash(old_lines), squash(lines)
        ratio = after / before if before else 0
        result = {'书名': info['title'], '作者': info['author'], '原文字数': before,
                  '现字数': after, '保留比例': round(ratio, 4)}
        if not 0.98 <= ratio <= 1.03:
            errors.append(f'正文字数变化异常（{ratio:.1%}），可能丢章或重复')
        if old.get('title') and old['title'] != info['title']:
            errors.append('书名发生变化')
        if shutil.which('epubcheck'):
            try:
                r = subprocess.run(['epubcheck', a.book], capture_output=True, text=True, timeout=120)
                result['epubcheck'] = '通过' if r.returncode == 0 else (r.stdout + r.stderr)[-2000:]
            except subprocess.TimeoutExpired:
                result['epubcheck'] = '执行超时（>120s）'
    result.update({'通过': not errors, '问题': errors})
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(1 if errors else 0)

def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, 'reconfigure'):
            stream.reconfigure(encoding='utf-8')
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='cmd', required=True)
    def add(name, fn):
        s = sub.add_parser(name)
        s.add_argument('book')
        s.set_defaults(fn=fn)
        return s
    add('inspect', inspect).add_argument('--reference', help='原版目录文件，每行一个章节标题')
    add('backup', backup)
    b = add('build', build)
    for o in ('--kaf', '--author', '--cover', '--match'):
        b.add_argument(o)
    s = add('sample', sample)
    s.add_argument('-n', type=int, default=60)
    s.add_argument('--seed', type=int)
    q = add('polish', polish)
    q.add_argument('--fixes')
    q.add_argument('--no-red', action='store_true')
    q.add_argument('--no-tidy', action='store_true')
    add('verify', verify).add_argument('--original', required=True, help='backup 打印出的备份文件')
    a = p.parse_args()
    a.fn(a)

if __name__ == '__main__':
    main()
