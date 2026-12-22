"""集めた動画から「伸びている動画の共通点」を数える

注意: ここで分かるのは相関（伸びた動画に多い特徴）であって、因果（そうすれば伸びる）ではありません。
"""
from __future__ import annotations
import html, re, statistics
from collections import Counter
from datetime import datetime, timedelta, timezone

from .trends import _parse_time

JST = timezone(timedelta(hours=9))
_WORD = re.compile(r"[一-龥々]{2,}|[ァ-ヶー]{2,}|[A-Za-z]{3,}")
_TAG = re.compile(r"[#＃]([^\s#＃]+)")
_EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")

TITLE_FEATURES = [
    ("数字が入っている", lambda t: bool(re.search(r"[0-9０-９]", t))),
    ("【】のかっこ書き", lambda t: "【" in t),
    ("疑問形（？・なぜ）", lambda t: bool(re.search(r"[?？]|なぜ|どうして", t))),
    ("！で強調", lambda t: bool(re.search(r"[!！]", t))),
    ("損・知らない・やってはいけない", lambda t: bool(re.search(r"損|知らない|いけない|NG|間違", t))),
    ("意外性（実は・意外・本当は）", lambda t: bool(re.search(r"実は|意外|本当は|衝撃", t))),
    ("手軽さ（だけ・簡単・すぐ）", lambda t: bool(re.search(r"だけ|簡単|すぐ|秒で|分で", t))),
    ("ハッシュタグ入り", lambda t: bool(_TAG.search(t))),
    ("絵文字入り", lambda t: bool(_EMOJI.search(t))),
]
BUCKETS = [(15, "〜15秒"), (30, "16〜30秒"), (45, "31〜45秒"), (60, "46〜60秒"), (10**9, "61秒〜")]


def bucket_of(sec: int) -> str:
    return next(label for limit, label in BUCKETS if sec <= limit)


def enrich(rows: list[dict], now: datetime | None = None) -> list[dict]:
    """1日あたり再生数・反応率・フォロワー比を足す。"""
    now = now or datetime.now(timezone.utc)
    out = []
    for r in rows:
        r = dict(r)
        pub = _parse_time(r.get("published_at", ""))
        age = max((now - pub).total_seconds() / 86400, 0.5) if pub else None
        r["age_days"] = round(age, 1) if age else None
        # 公開日が分からない動画は、再生数そのものを勢いの代わりに使う
        r["views_per_day"] = round(r["views"] / age) if age else r["views"]
        r["engagement"] = round((r["likes"] + r["comments"]) / r["views"], 4) if r["views"] else 0.0
        r["breakout"] = round(r["views"] / r["followers"], 1) if r.get("followers") else None
        r["hour_jst"] = pub.astimezone(JST).hour if pub else None
        out.append(r)
    out.sort(key=lambda x: x["views_per_day"], reverse=True)
    return out


def analyze(rows: list[dict], source: str = "", now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    rows = enrich(rows, now)
    n = len(rows)
    n_top = min(n, max(3, n // 3)) if n else 0
    top, rest = rows[:n_top], rows[n_top:]

    def rate(group, fn):
        return round(sum(1 for r in group if fn(r["title"])) / len(group), 2) if group else None

    feats = [{"name": name, "top": rate(top, fn), "rest": rate(rest, fn)} for name, fn in TITLE_FEATURES]
    feats.sort(key=lambda f: (f["top"] or 0) - (f["rest"] or 0), reverse=True)

    words, tags = Counter(), Counter()
    for r in top:
        text = r["title"] + " " + r.get("description", "")[:300]
        found_tags = {t.strip("、。!！?？") for t in _TAG.findall(text)}
        tags.update(found_tags)
        words.update(set(_WORD.findall(_TAG.sub(" ", r["title"]))))

    durations = []
    for _, label in BUCKETS:
        grp = [r for r in rows if r["duration_sec"] and bucket_of(r["duration_sec"]) == label]
        if grp:
            durations.append({"bucket": label, "count": len(grp),
                              "median_views_per_day": round(statistics.median(g["views_per_day"] for g in grp))})
    best = max(durations, key=lambda d: d["median_views_per_day"])["bucket"] if durations else None

    hours = Counter(r["hour_jst"] for r in top if r["hour_jst"] is not None)
    notes = [
        "伸びた動画に多い特徴を数えただけで、同じ形にすれば伸びるという保証ではありません（相関であって因果ではない）。",
        "再生数の多い順に集めているため、伸びなかった大多数の動画は入っていません（生存者バイアス）。",
    ]
    if n < 30:
        notes.append(f"対象が {n} 本と少ないため、割合の差は偶然でも出ます。目安としてご覧ください。")
    return {
        "generated_at": now.astimezone(JST).strftime("%Y-%m-%d %H:%M"),
        "source": source, "count": n, "top_count": n_top,
        "top": [{k: r.get(k) for k in ("platform", "title", "url", "channel", "duration_sec", "views",
                                       "views_per_day", "engagement", "breakout", "age_days")}
                for r in rows[:10]],
        "title_features": feats,
        "keywords": words.most_common(15),
        "hashtags": tags.most_common(10),
        "durations": durations, "best_duration": best,
        "hours_jst": sorted(hours.items(), key=lambda kv: -kv[1])[:5],
        "median_title_len_top": round(statistics.median(len(r["title"]) for r in top)) if top else None,
        "notes": notes,
    }


def summary_text(a: dict) -> str:
    """台本づくりに渡す要約（人が読んでも分かる形）。"""
    if not a.get("count"):
        return "傾向データなし。"
    L = [f"対象 {a['count']} 本（出どころ: {a['source']}）。勢い上位 {a['top_count']} 本とそれ以外を比べた結果:"]
    for f in a["title_features"]:
        if f["top"] is None:
            continue
        rest = "—" if f["rest"] is None else f"{f['rest']:.0%}"
        L.append(f"- 題名に「{f['name']}」: 上位 {f['top']:.0%} / それ以外 {rest}")
    if a["best_duration"]:
        L.append("- 長さ別の1日あたり再生数（中央値）: " + "、".join(
            f"{d['bucket']} {d['median_views_per_day']:,}（{d['count']}本）" for d in a["durations"]))
    if a["median_title_len_top"]:
        L.append(f"- 上位の題名の長さ（中央値）: {a['median_title_len_top']} 文字")
    if a["keywords"]:
        L.append("- 上位の題名に多いことば: " + "、".join(w for w, _ in a["keywords"][:10]))
    if a["hashtags"]:
        L.append("- 上位に多いハッシュタグ: " + "、".join("#" + w for w, _ in a["hashtags"][:8]))
    if a["hours_jst"]:
        L.append("- 上位の投稿時刻（日本時間）: " + "、".join(f"{h}時台" for h, _ in a["hours_jst"][:3]))
    L.append("- 勢い上位の題名の例: " + " / ".join(t["title"] for t in a["top"][:5]))
    return "\n".join(L)


def report_html(a: dict) -> str:
    e = html.escape

    def table(head, body):
        th = "".join(f"<th>{e(h)}</th>" for h in head)
        trs = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in body)
        return f"<table><tr>{th}</tr>{trs}</table>"

    def pct(v):
        return "—" if v is None else f"{v:.0%}"

    top_rows = []
    for t in a["top"]:
        title = e(t["title"])
        if t.get("url"):
            title = f'<a href="{e(t["url"])}">{title}</a>'
        top_rows.append([title, e(t["platform"]), f"{t['duration_sec']}秒" if t["duration_sec"] else "—",
                         f"{t['views']:,}", f"{t['views_per_day']:,}", pct(t["engagement"]),
                         "—" if t["breakout"] is None else f"{t['breakout']}倍"])
    parts = [
        "<!doctype html><meta charset='utf-8'><title>ショート動画 傾向レポート</title>",
        "<style>body{font-family:sans-serif;max-width:960px;margin:24px auto;padding:0 16px;line-height:1.7}"
        "table{border-collapse:collapse;width:100%;margin:8px 0 24px}th,td{border:1px solid #ccc;padding:6px 8px;"
        "text-align:left;font-size:14px}th{background:#f3f3f3}.note{background:#fff8e1;padding:8px 16px;border-radius:6px}</style>",
        f"<h1>ショート動画 傾向レポート</h1><p>{e(a['generated_at'])} 作成 ／ 対象 {a['count']} 本 ／ 出どころ: {e(a['source'])}</p>",
        "<div class='note'><b>読み方の注意</b><ul>" + "".join(f"<li>{e(n)}</li>" for n in a["notes"]) + "</ul></div>",
        "<h2>勢いのある動画（1日あたり再生数の順）</h2>",
        table(["題名", "場所", "長さ", "再生数", "1日あたり", "反応率", "フォロワー比"], top_rows),
        f"<h2>題名の特徴（勢い上位 {a['top_count']} 本 と それ以外）</h2>",
        table(["特徴", "上位での割合", "それ以外での割合"],
              [[e(f["name"]), pct(f["top"]), pct(f["rest"])] for f in a["title_features"]]),
        "<h2>長さ別</h2>",
        table(["長さ", "本数", "1日あたり再生数（中央値）"],
              [[e(d["bucket"]), d["count"], f"{d['median_views_per_day']:,}"] for d in a["durations"]]),
        "<h2>上位に多いことば・ハッシュタグ・投稿時刻</h2><ul>",
        "<li>ことば: " + e("、".join(f"{w}（{c}）" for w, c in a["keywords"]) or "—") + "</li>",
        "<li>ハッシュタグ: " + e("、".join(f"#{w}（{c}）" for w, c in a["hashtags"]) or "—") + "</li>",
        "<li>投稿時刻（日本時間）: " + e("、".join(f"{h}時台（{c}本）" for h, c in a["hours_jst"]) or "—") + "</li></ul>",
    ]
    return "\n".join(parts)
