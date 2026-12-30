"""Publish a reviewed H3 worksheet, offline report and matching image package together."""
import argparse
from base64 import b64decode
from hashlib import sha256
from html import escape, unescape
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import quote
from zipfile import ZipFile, BadZipFile

EMBED = Path(__file__).with_name('embed-images.cjs')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return path.read_text(encoding='utf-8-sig')


def register(text):
    rows, groups = {}, []
    title, fenced, group = '', False, None
    for line in text.splitlines():
        if line.startswith('```'):
            fenced = not fenced
        elif not fenced:
            if line.startswith('### '):
                title, group = line[4:], None
            elif line.startswith('- 图片 '):
                key, value = line[5:].split('：', 1)
                rows[key] = json.loads(value)
            elif line.startswith('- 挂图顺序：'):
                require(group is None and title, '挂图顺序重复或缺少段标题')
                ids = json.loads(line.split('：', 1)[1])
                require(isinstance(ids, list) and all(isinstance(k, str) for k in ids), '挂图顺序须为图号数组')
                require(len(set(ids)) == len(ids), title + ' 重复挂图')
                group = {'title': title, 'ids': ids}
                groups.append(group)
            elif line.startswith('- 参考快照：') and group is not None:
                group['snapshot'] = json.loads(line.split('：', 1)[1])
    for g in groups:
        for key in g['ids']:
            require(key in rows, '未登记图号：' + key)
        expected = [rows[k]['文件'] + '@' + rows[k]['修订'] for k in g['ids']]
        if 'snapshot' in g:
            require(g['snapshot'][:len(expected)] == expected, g['title'] + ' 参考快照与图号或修订不一致')
    return rows, groups


def embedded(page, name):
    match = re.search(r'<script id="' + name + r'" type="application/json">(.*?)</script>', page, re.S)
    require(match, '报告缺少 ' + name)
    return json.loads(match[1])


def index_page(rows, links, sections):
    parts = ['''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>资产图索引</title>
<style>body{margin:3vw auto;padding:0 4%;max-width:1280px;color:#183e35;background:#f5f5ee;font:15px/1.65 system-ui}
section{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(195px,100%),1fr));gap:15px}
article{background:white;padding:12px;border-radius:10px;overflow-wrap:anywhere}
img{width:100%;max-height:340px;display:block;object-fit:contain;margin-bottom:8px}
a{color:#146652}summary{cursor:pointer}</style><h1>资产图索引</h1>
<p>点击查看原图。各段从 Picture 1 开始，待补位置不顺延。文件已备不代表平台已上传。</p>''']
    for heading, items in sections:
        if not items:
            continue
        parts.append('<h2>' + escape(heading) + '</h2><section>')
        for label, key, rel in items:
            parts.append('<article>')
            if rel:
                url = quote(rel.as_posix())
                parts.append(f'<a href="{url}"><img alt="{escape(label)}" src="{url}">{escape(rel.name)}</a><br>')
                links.add(rel)
            else:
                parts.append('<strong>待补</strong> ')
            parts.append(escape(label))
            if key:
                p = rows[key]
                parts.append(' · ' + escape(p['修订'] + ' · ' + p['状态']))
                if p.get('提示词'):
                    parts.append('<details><summary>生图提示词</summary>' + escape(p['提示词']) + '</details>')
            parts.append('</article>')
        parts.append('</section>')
    return '\n'.join(parts) + '</html>\n'


def assemble(args, stage, root):
    md = stage / args.output.name
    subprocess.run(['node', EMBED, args.input, args.originals, md, *args.card], check=True)
    text, page = read(md), read(md.with_suffix('.html'))
    source = re.search(r'<textarea id="source" hidden>(.*?)</textarea>', page, re.S)
    require(source and unescape(source[1]) == text, 'HTML 与制作单不一致')
    rows, groups = register(text)
    images = embedded(page, 'embedded-pictures')
    cards = embedded(page, 'source-cards')
    previous = register(read(args.output))[0] if args.output.exists() else {}
    files, paths, sources = {}, {}, []
    for key, p in rows.items():
        if key not in images:
            require(p['状态'] in ('待出图', '已有提示词'), key + ' 缺原图')
            continue
        data = images[key]
        raw = b64decode(data['base64'], validate=True)
        require(data['file'] == p['文件'] and data['revision'] == p['修订'], key + ' 报告错版')
        require(raw == (args.originals / p['文件']).read_bytes() and
                sha256(raw).hexdigest() == p['原图摘要'], key + ' 原图与报告不符')
        old = previous.get(key, {})
        if old.get('原图摘要') and old['原图摘要'] != p['原图摘要']:
            require(int(p['修订'][1:]) > int(old['修订'][1:]), key + ' 换图须递增修订')
        if p.get('基准'):
            base = rows.get(p['基准'])
            require(base and p.get('基准版') == base['文件'] + '@' + base['修订'], key + ' 基准已变，先重核派生图')
        paths[key] = Path('原图') / p['文件']
        files[paths[key]] = raw
    require(len(cards) == len(args.card), '设定卡数量不符')
    for path, record in zip(args.card, cards):
        rel = Path('造型来源') / path.name
        files[rel] = path.read_bytes()
        require(record['file'] == path.name and b64decode(record['base64']) == files[rel], '设定卡与报告不符')
        sources.append(('原设定卡 · 不占上传槽', None, rel))
    sections = [('造型来源', sources), ('原图', [(k, k, paths.get(k)) for k in rows])]
    slots = 0
    for n, g in enumerate(groups, 1):
        prefix = f'{n:02d}_'
        existing = list((root / '分段上传').glob(prefix + '*'))
        require(len(existing) <= 1 and all(p.is_dir() for p in existing), prefix + '段目录不唯一')
        title = re.sub(r'^\d+[\s·._-]*', '', g['title'])
        title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title)[:36].rstrip(' .')
        folder = existing[0].name if existing else prefix + (title or '分段')
        items = []
        for pos, key in enumerate(g['ids'], 1):
            rel = None
            if key in paths:
                rel = Path('分段上传') / folder / (f'{pos:02d}_' + paths[key].name)
                files[rel] = files[paths[key]]
                slots += 1
            items.append((f'Picture {pos} · {key}', key, rel))
        sections.append((g['title'], items))
    links = set()
    index = index_page(rows, links, sections)
    require(links == set(files), '索引有漏图')
    files[Path('资产图索引.html')] = index.encode('utf-8')
    package = stage / root.name
    with ZipFile(stage / (root.name + '.zip'), 'x') as z:
        for rel, raw in files.items():
            dest = package / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)
            z.write(dest, root.name + '/' + rel.as_posix())
    print(f'原图 {len(paths)}/{len(rows)}，分段副本 {slots}，设定卡 {len(cards)}')
    return files


def verify(folder, names, files, report_bytes):
    for name, raw in report_bytes.items():
        require((folder / name).read_bytes() == raw, '报告不同步：' + name)
    root, archive = names[2:]
    package = folder / root
    actual = {p.relative_to(package) for p in package.rglob('*') if p.is_file()}
    require(actual == set(files), '资产目录缺件或有残留')
    with ZipFile(folder / archive) as z:
        require(len(z.namelist()) == len(files), 'ZIP 数量不符')
        for rel, raw in files.items():
            require((package / rel).read_bytes() == raw, '磁盘不同步：' + str(rel))
            require(z.read(root + '/' + rel.as_posix()) == raw, 'ZIP 不同步：' + str(rel))


def publish(args):
    dest = args.output
    match = re.search(r'_(v\d+)\.md$', dest.name)
    require(match, '输出文件名须以 _vNN.md 结尾')
    folder = dest.parent
    name = args.assets or '资产图_' + match[1]
    require(re.fullmatch(r'[^<>:"/\\|?*\x00-\x1f]+_' + match[1], name), '资产目录名须为同版单个目录名')
    names = [dest.name, dest.with_suffix('.html').name, name, name + '.zip']
    root = folder / name
    present = [folder / n for n in names if (folder / n).exists()]
    require(not present or args.update or args.check, '目标已存在，核实版本后使用 --update 或另存')
    require(not any(p.is_symlink() for p in present), '不能替换链接')
    if root.exists():
        require(root.is_dir() and dest.is_file(), '已有资产目录缺少对应制作单，先核对项目')
        require(all(p.name in ('原图', '分段上传', '资产图索引.html', '造型来源') for p in root.iterdir()),
                '资产目录有其他资料，请先另存或分离')
        require(not any(p.is_symlink() for p in root.rglob('*')), '资产目录含链接，请先核对')
        require(not (root / '造型来源').exists() or args.card, '需用 --card 明确列出本版设定卡')
    with tempfile.TemporaryDirectory(dir=folder, prefix='.h3-') as temp:
        stage = Path(temp)
        files = assemble(args, stage, root)
        reports = {n: (stage / n).read_bytes() for n in names[:2]}
        verify(stage, names, files, reports)
        if args.check:
            verify(folder, names, files, reports)
            print('只读核对通过')
            return
        saved, installed = [], []
        try:
            if present:
                history = folder / '历史备份'
                history.mkdir(exist_ok=True)
                backup = Path(tempfile.mkdtemp(dir=history, prefix=dest.stem + '_'))
                print('备份：', backup)
                for path in present:
                    saved.append(path.rename(backup / path.name))
            for n in names:
                installed.append((stage / n).rename(folder / n))
            verify(folder, names, files, reports)
        except BaseException:
            for path in reversed(installed):
                path.rename(stage / path.name)
            for path in saved:
                path.rename(folder / path.name)
            raise
    print('已同步并回读：', '、'.join(names))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path, help='已复核的工作稿 Markdown')
    parser.add_argument('originals', type=Path, help='本次完整原图目录')
    parser.add_argument('output', type=Path, help='目标制作单，如 output/剧名_v03.md')
    parser.add_argument('--assets', help='同级资产目录名，默认 资产图_vNN')
    parser.add_argument('--card', action='append', type=Path, default=[], help='原设定卡，可重复')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--update', action='store_true', help='备份并更新同一版本')
    mode.add_argument('--check', action='store_true', help='只核对正式文件，不替换')
    try:
        publish(parser.parse_args())
    except (ValueError, OSError, KeyError, BadZipFile, subprocess.CalledProcessError) as exc:
        sys.exit('同步未完成：' + str(exc))
