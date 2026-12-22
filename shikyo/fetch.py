"""農林水産省「青果物卸売市場調査（旬別結果）」のCSVを集めて data/market.js を作る。

使い方: python shikyo/fetch.py     （追加ライブラリは不要）
2回目からは、足りない旬と、直近3旬（あとから直されることがあるため）だけを取り直す。
"""
import csv
import datetime
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

BASE = "https://www.maff.go.jp/j/tokei/syohi/shunbetu"
OUT = Path(__file__).parent / "data" / "market.js"
PREFIX = "window.MARKET="
KEEP = 37      # 残す旬の数（1年と1旬。去年の同じころまで見える）
REFRESH = 3    # 毎回取り直す直近の旬の数
NATION = "全国の主要市場"
CITIES = {"5101": "札幌市", "0401": "仙台市", "1301": "東京都", "1401": "横浜市", "1701": "金沢市",
          "2301": "名古屋市", "2601": "京都市", "2701": "大阪市", "2801": "神戸市", "3401": "広島市",
          "3701": "高松市", "4001": "北九州市", "4002": "福岡市", "4701": "沖縄県"}
LINK = re.compile(r"csv/(\d{4}[123])(?:s_syuyo|st_(\d{4})_\w+)\.csv")


def get(url, tries=3):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; vegetable-market-report)"})
    for n in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404 or n == tries - 1:
                raise
        except OSError:
            if n == tries - 1:
                raise
        time.sleep(2 * (n + 1))


def label(pid):
    return f"20{pid[:2]}年{int(pid[2:4])}月{'上中下'[int(pid[4]) - 1]}旬"


def num(s):
    """数値に直す。「－」や空欄（データなし）は None。"""
    try:
        v = float(s.strip())
    except ValueError:
        return None
    return int(v) if v.is_integer() else v


def parse(raw, pid):
    """CSV1枚 → {品目: {"v": [数量t, 価格円/kg, 前年比%, 前旬比%], "o": [[産地, 数量t], ...]}}（野菜だけ）"""
    text = raw.decode("cp932")
    want = f"{int(pid[:2]) - 18:02d}年{pid[2:4]}月{'上中下'[int(pid[4]) - 1]}旬"  # 2026年=令和8年
    head, sep, body = text.partition("品目名")
    if not sep or want not in head:
        raise ValueError(f"{pid}: CSVの形が想定と違います（{want} が見つかりません）")
    rows = csv.reader(io.StringIO(sep + body))
    cols = [c.strip() for c in next(rows)]
    if cols != ["品目名", "品目コード", "産地名", "産地コード", "数量(t)", "価格(円)", "対前年同旬比数量(%)",
                "対前年同旬比価格(%)", "対前旬比数量(%)", "対前旬比価格(%)"]:
        raise ValueError(f"{pid}: 列の並びが変わっています {cols}")
    out, parent, name = {}, "", ""
    for r in rows:
        if len(r) < 10 or not r[1].strip().startswith("3"):   # 3万番台=野菜、5万番台=果実
            continue
        raw_name = re.sub(r"[\s　]", "", r[0])
        place = re.sub(r"[\s　]", "", r[2])
        if place:
            if name:
                out[name]["o"].append([place, num(r[4])])
        else:
            if raw_name == "うち輸入":      # いろいろな品目の下に同じ名前で出てくる
                name = f"{parent}（輸入）"
            else:
                name = parent = raw_name
            if name in out:
                raise ValueError(f"{pid}: 「{name}」が2回出てきます")
            out[name] = {"v": [num(r[4]), num(r[5]), num(r[7]), num(r[9])], "o": []}
    if not out:
        raise ValueError(f"{pid}: 野菜の行がありません")
    return out


def find_links(this_year):
    links = {}   # (旬, 都市名) -> URL
    for year in range(this_year - 2, this_year + 1):
        for page in ("syuyo", "toshi"):
            try:
                html = get(f"{BASE}/{year}/hinmoku_santi_{page}.html").decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                if e.code == 404:    # 年の初めなど、まだページがない
                    continue
                raise
            for m in LINK.finditer(html):
                city = CITIES.get(m[2]) if m[2] else NATION
                if city:
                    links[m[1], city] = f"{BASE}/{year}/{m[0]}"
    return links


def load_old():
    if not OUT.exists():
        return {}
    d = json.loads(OUT.read_text("utf-8").removeprefix(PREFIX).rstrip().rstrip(";"))
    got = {}
    for name, cities in d["data"].items():
        for city, cells in cities.items():
            for i, v in enumerate(cells):
                if v:
                    o = d["origins"].get(name, [])
                    got.setdefault((d["periods"][i]["id"], city), {})[name] = {
                        "v": v, "o": (o[i] if city == NATION and i < len(o) else None) or []}
    return got


def build(got):
    """{(旬, 都市): parseの結果} → 画面に渡す形"""
    ids = sorted({p for p, c in got if c == NATION})[-KEEP:]
    cities = [c for c in [NATION, *CITIES.values()] if any((p, c) in got for p in ids)]
    names = []
    for p in reversed(ids):          # 新しい旬の並び順を優先
        names += [n for n in got[p, NATION] if n not in names]
    data = {n: {} for n in names}
    for n in names:
        for c in cities:
            cells = [got.get((p, c), {}).get(n, {}).get("v") for p in ids]
            if any(cells):
                data[n][c] = cells
    return {
        "source": "「青果物卸売市場調査（旬別結果）」（農林水産省）",
        "sourceUrl": f"{BASE}/index.html",
        "periods": [{"id": p, "label": label(p)} for p in ids],
        "cities": cities, "items": names, "data": data,
        "origins": {n: [got[p, NATION].get(n, {}).get("o", []) for p in ids] for n in names},
    }


def main():
    links = find_links(datetime.date.today().year)
    ids = sorted({p for p, c in links if c == NATION})[-KEEP:]
    if not ids:
        sys.exit("CSVのリンクが見つかりません。農林水産省のページの作りが変わった可能性があります。")
    old = load_old()
    fresh = set(ids[-REFRESH:])
    todo = [k for k in links if k[0] in ids and (k[0] in fresh or k not in old)]
    print(f"{label(ids[0])}〜{label(ids[-1])}: {len(todo)}枚を取得します")
    with ThreadPoolExecutor(4) as ex:
        new = dict(zip(todo, ex.map(lambda k: parse(get(links[k]), k[0]), todo)))
    d = build({**old, **new})
    OUT.parent.mkdir(exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(PREFIX + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ";\n", "utf-8")
    os.replace(tmp, OUT)
    print(f"完了: {len(d['items'])}品目 × {len(d['cities'])}地域 × {len(d['periods'])}旬 / {OUT.stat().st_size // 1024}KB")


if __name__ == "__main__":
    main()
