"""野菜市況: CSVの読み取りと、画面に渡す形への変換"""
import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("shikyo_fetch", Path(__file__).parents[1] / "shikyo" / "fetch.py")
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)

HEAD = ("青果物卸売市場調査（旬別結果）\r\n　\r\n08年12月上旬\r\n\r\n主要卸売市場計,0000\r\n\r\n"
        "品目名, 品目コード, 産地名, 産地コード, 数量(t), 価格(円), 対前年同旬比数量(%), 対前年同旬比価格(%), 対前旬比数量(%), 対前旬比価格(%)\r\n")
ROWS = ("だいこん,30100, , , 7169.3, 115,85.9,153.3, 103.7,103.6\r\n"
        "だいこん,30100, 千　葉, 012, 1895.6, 121, , , ,\r\n"
        "かぼちゃ,34200, , , 10, 300,－,－, 90,95\r\n"
        "　　うち輸入,34201, , , 5, 200,100,100, 90,95\r\n"
        "しょうが,37200, , , 8, 700,100,100, 90,95\r\n"
        "　　うち輸入,37201, , , 2, 400,100,100, 90,95\r\n"
        "メロン,50850, , , 13.7, 565, 84.2,126.7, 145.3, 104.1\r\n")


def parsed():
    return f.parse((HEAD + ROWS).encode("cp932"), "26121")


def test_values_and_origins():
    assert parsed()["だいこん"] == {"v": [7169.3, 115, 153.3, 103.6], "o": [["千葉", 1895.6]]}


def test_missing_is_none_and_fruit_is_skipped():
    d = parsed()
    assert d["かぼちゃ"]["v"][2] is None
    assert "メロン" not in d


def test_imports_are_kept_apart():
    d = parsed()
    assert d["かぼちゃ（輸入）"]["v"][1] == 200 and d["しょうが（輸入）"]["v"][1] == 400


def test_wrong_period_or_columns_is_rejected():
    with pytest.raises(ValueError):
        f.parse((HEAD + ROWS).encode("cp932"), "26113")
    with pytest.raises(ValueError):
        f.parse((HEAD.replace("価格(円)", "金額(円)") + ROWS).encode("cp932"), "26121")


def test_build_and_reload_round_trip(tmp_path, monkeypatch):
    import json
    got = {("26121", f.NATION): parsed(), ("26121", "札幌市"): {"だいこん": {"v": [1, 100, None, None], "o": []}}}
    d = f.build(got)
    assert d["periods"] == [{"id": "26121", "label": "2026年12月上旬"}]
    assert d["data"]["だいこん"]["札幌市"] == [[1, 100, None, None]]
    out = tmp_path / "market.js"
    out.write_text(f.PREFIX + json.dumps(d, ensure_ascii=False) + ";\n", "utf-8")
    monkeypatch.setattr(f, "OUT", out)
    assert f.build(f.load_old()) == d
