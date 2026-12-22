"""懸賞手帳の拡張機能（kensho/extension）が、アプリ本体と食い違っていないかを確かめる。"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / 'kensho' / 'index.html'
EXT = ROOT / 'kensho' / 'extension'


def test_fill_js_matches_app():
    # fill.js は update_fill.py で index.html から写したもの。アプリだけ直して写し忘れると、拡張機能の入力が古いままになる
    src = APP.read_text(encoding='utf-8')
    start = src.index('function kenshoFill(p,opt){')
    end = src.index('\nfunction bookmarkletCode(){', start)
    assert src[start:end].rstrip() in (EXT / 'fill.js').read_text(encoding='utf-8'), \
        'kensho/extension/update_fill.py を実行して fill.js を更新してください'


def test_manifest_files_exist():
    m = json.loads((EXT / 'manifest.json').read_text(encoding='utf-8'))
    assert m['manifest_version'] == 3
    files = [m['action']['default_popup']] + [f for cs in m['content_scripts'] for f in cs['js']]
    for f in files:
        assert (EXT / f).exists(), f


def test_app_has_bridge_marker():
    assert '<meta name="kensho-app" content="1">' in APP.read_text(encoding='utf-8')
