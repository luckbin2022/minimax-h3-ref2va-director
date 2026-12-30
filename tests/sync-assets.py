"""Run with python tests/sync-assets.py. All pictures and outputs are temporary."""
import base64
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
OTHER = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZioAAAAASUVORK5CYII=')


def test(root):
    originals = root / '输入'
    originals.mkdir()
    draft = root / '工作.md'
    target = root / '样片_v02.md'
    report = target.with_suffix('.html')
    assets = root / '资产图_v02'
    bundle = assets.with_suffix('.zip')
    card = root / '设定 & 卡.png'
    card.write_bytes(PNG)
    filename = '角色 #1&2.png'
    extra = '稍后出图.png'
    (originals / filename).write_bytes(PNG)
    (originals / '未登记.png').write_bytes(OTHER)
    draft.write_text(f'''# 练习
## 人物资产
### C001 · 甲
- 图片 C001-V01：{{"文件":"{filename}","修订":"r1","状态":"待出图","提示词":"正面 <白底>"}}
- 图片 C001-V02：{{"文件":"{extra}","修订":"r1","状态":"待出图"}}
## 第一场
### 01 · 开场
- 挂图顺序：["C001-V02","C001-V01"]
- 参考快照：["{extra}@r1","{filename}@r1"]
```text
- 挂图顺序：["不存在"]
```
### 02 · 结尾
- 挂图顺序：["C001-V01"]
''', encoding='utf-8')
    script = ROOT / 'scripts/sync-assets.py'
    assert script.is_file(), 'v4.3 只写报告，未同步原图、分段副本和 ZIP'

    def run(*args, error=None):
        result = subprocess.run([sys.executable, '-X', 'utf8', script, draft, originals, target,
                                 '--card', card, *args], capture_output=True, encoding='utf-8')
        if error:
            assert result.returncode and error in result.stderr, result.stderr
        else:
            assert result.returncode == 0, result.stderr

    run()
    run('--check')
    assert not (assets / '原图' / '未登记.png').exists()
    assert not list((assets / '分段上传').rglob('01_稍后出图.png'))
    assert '待补' in (assets / '资产图索引.html').read_text(encoding='utf-8')
    original_page = report.read_bytes()
    original_zip = bundle.read_bytes()
    run(error='已存在')
    (originals / filename).write_bytes(OTHER)
    run('--update', error='修订')
    assert report.read_bytes() == original_page
    changed = draft.read_text(encoding='utf-8').replace('r1', 'r2')
    draft.write_text(changed.replace('["C001-V01"]', '["C001-V99"]'), encoding='utf-8')
    run('--update', error='未登记')
    assert report.read_bytes() == original_page
    draft.write_text(changed.replace(filename+'@r2', filename+'@r1'), encoding='utf-8')
    run('--update', error='参考快照')
    draft.write_text(changed, encoding='utf-8')
    (originals / extra).write_bytes(PNG)
    run('--update')
    assert any(f.read_bytes() == original_page for f in (root / '历史备份').rglob(report.name))
    page = report.read_text(encoding='utf-8')
    embedded = json.loads(re.search(r'<script id="embedded-pictures"[^>]*>(.*?)</script>', page, re.S)[1])
    assert base64.b64decode(embedded['C001-V01']['base64']) == OTHER
    assert '设定 & 卡.png' in page and '已核验' not in target.read_text(encoding='utf-8')
    assert (assets / '原图' / filename).read_bytes() == OTHER
    copies = sorted((assets / '分段上传').rglob('*' + filename))
    assert [p.name[:3] for p in copies] == ['02_', '01_']
    assert all(f.read_bytes() == OTHER for f in copies)
    index = (assets / '资产图索引.html').read_text(encoding='utf-8')
    assert '%23' in index and '&lt;白底&gt;' in index and '../' not in index
    with ZipFile(bundle) as z:
        assert z.testzip() is None
        assert z.read(f'{assets.name}/造型来源/{card.name}') == PNG
        assert all(z.read(p.relative_to(root).as_posix()) == OTHER for p in copies)
    # An old upload copy or stale archive must not be hidden by a correct report.
    copies[0].write_bytes(PNG)
    run('--check', error='磁盘不同步')
    assert copies[0].read_bytes() == PNG
    run('--update')
    assert copies[0].read_bytes() == OTHER
    bundle.write_bytes(original_zip)
    run('--check', error='ZIP')
    run('--update')
    run('--check')
    run('--update', '--assets', '资产图_v03', error='同版')
    print('OK partial set, replacement, same-name revision guard, reused slots, card, index, ZIP and backups')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        test(Path(tmp))
