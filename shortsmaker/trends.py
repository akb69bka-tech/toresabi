"""伸びているショート動画の収集

- YouTube: 公式の YouTube Data API v3（search.list → videos.list → channels.list）
- Instagram / Facebook: 公開の「人気リール一覧」を取れる公式 API が無いため、
  自分で見つけたリールを CSV に書き足す方式（規約違反になるスクレイピングはしません）
- API キーが無いとき: 動作確認用のサンプル（架空のデータ）
"""
from __future__ import annotations
import csv, os, re
from datetime import datetime, timedelta, timezone

API = "https://www.googleapis.com/youtube/v3"
_DUR = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")


def parse_duration(iso: str) -> int:
    """ISO 8601 の長さ（PT1M5S など）を秒にする。読めなければ 0。"""
    m = _DUR.match(iso or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def _parse_time(s: str) -> datetime | None:
    if not s:
        return None
    try:
        t = datetime.fromisoformat(s.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def _int(v) -> int:
    try:
        return int(float(str(v).replace(",", "") or 0))
    except ValueError:
        return 0


def _chunks(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def fetch_youtube(cfg: dict, session=None, now: datetime | None = None) -> list[dict]:
    """キーワードごとに再生数の多い短尺動画を集める。

    使用量の目安: search.list は 1 回 100 ユニット（既定の上限は 1 日 10,000）。
    キーワード 3 つなら 1 回の実行で約 300 ユニット強です。
    """
    import requests
    t = cfg["trends"]
    key = t["youtube_api_key"]
    s = session or requests.Session()
    now = now or datetime.now(timezone.utc)
    after = (now - timedelta(days=int(t["days"]))).strftime("%Y-%m-%dT%H:%M:%SZ")

    def get(path, **params):
        r = s.get(f"{API}/{path}", params={**params, "key": key}, timeout=30)
        if r.status_code != 200:
            try:
                msg = r.json()["error"]["message"]
            except Exception:
                msg = r.text[:200]
            raise RuntimeError(f"YouTube API エラー（{r.status_code}）: {msg}")
        return r.json()

    found: dict[str, str] = {}  # videoId -> keyword
    for kw in t["keywords"]:
        data = get("search", part="id", type="video", q=kw, order="viewCount",
                   videoDuration="short", publishedAfter=after, regionCode=t["region"],
                   relevanceLanguage="ja", maxResults=min(int(t["per_keyword"]), 50))
        for it in data.get("items", []):
            vid = it.get("id", {}).get("videoId")
            if vid:
                found.setdefault(vid, kw)

    rows = []
    for ids in _chunks(list(found), 50):
        data = get("videos", part="snippet,statistics,contentDetails", id=",".join(ids))
        for it in data.get("items", []):
            sn, st = it.get("snippet", {}), it.get("statistics", {})
            sec = parse_duration(it.get("contentDetails", {}).get("duration", ""))
            if not sec or sec > int(t["max_seconds"]):
                continue
            rows.append({
                "platform": "youtube", "id": it["id"], "keyword": found.get(it["id"], ""),
                "url": f"https://www.youtube.com/shorts/{it['id']}",
                "title": sn.get("title", ""), "description": sn.get("description", ""),
                "channel_id": sn.get("channelId", ""), "channel": sn.get("channelTitle", ""),
                "published_at": sn.get("publishedAt", ""), "duration_sec": sec,
                "views": _int(st.get("viewCount")), "likes": _int(st.get("likeCount")),
                "comments": _int(st.get("commentCount")), "followers": 0,
            })

    subs: dict[str, int] = {}
    for ids in _chunks(sorted({r["channel_id"] for r in rows if r["channel_id"]}), 50):
        data = get("channels", part="statistics", id=",".join(ids))
        for it in data.get("items", []):
            subs[it["id"]] = _int(it.get("statistics", {}).get("subscriberCount"))
    for r in rows:
        r["followers"] = subs.get(r["channel_id"], 0)
    return rows


MANUAL_HEADER = ["platform", "url", "title", "views", "likes", "comments",
                 "duration_sec", "published_at", "followers"]
MANUAL_EXAMPLE = [
    "# Instagram / Facebook で「伸びている」と感じたリールを 1 行ずつ書き足す表です。",
    "# published_at は 2026-12-01 の形。分からない数字は 0 のままで構いません。",
    ",".join(MANUAL_HEADER),
]


def load_manual(path: str) -> list[dict]:
    """手入力の CSV を読む。# で始まる行は無視。"""
    if not path or not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        lines = [ln for ln in f if ln.strip() and not ln.lstrip().startswith("#")]
    rows = []
    for i, r in enumerate(csv.DictReader(lines)):
        title = (r.get("title") or "").strip()
        if not title:
            continue
        rows.append({
            "platform": (r.get("platform") or "instagram").strip().lower(),
            "id": f"manual{i}", "keyword": "", "url": (r.get("url") or "").strip(),
            "title": title, "description": "", "channel_id": "", "channel": "",
            "published_at": (r.get("published_at") or "").strip(),
            "duration_sec": _int(r.get("duration_sec")), "views": _int(r.get("views")),
            "likes": _int(r.get("likes")), "comments": _int(r.get("comments")),
            "followers": _int(r.get("followers")),
        })
    return rows


def demo_rows(now: datetime | None = None) -> list[dict]:
    """API キーが無いときの動作確認用。数字も題名もすべて架空です。"""
    now = now or datetime.now(timezone.utc)
    base = [
        ("【3分】レンジだけで作る親子丼", 28, 2, 1850000, 91000, 620, 12000, 9),
        ("知らないと損！卵が10倍ふわふわになる方法", 34, 3, 2400000, 150000, 1900, 48000, 11),
        ("冷凍うどんはこう食べて #時短レシピ #節約ごはん", 21, 1, 960000, 43000, 310, 5200, 10),
        ("なぜ味噌汁は沸騰させてはいけないのか？", 41, 5, 1300000, 70000, 2400, 230000, 3),
        ("包丁いらず！5分で3品の作り置き", 52, 4, 720000, 30000, 280, 15000, 12),
        ("今日の晩ごはん記録", 58, 6, 38000, 900, 12, 21000, 8),
        ("作り置きおかず1週間分まとめ", 170, 9, 150000, 5200, 90, 88000, 2),
        ("鶏むね肉がパサつかない下ごしらえ【保存版】", 30, 2, 1100000, 82000, 700, 9000, 10),
        ("お弁当づくりの様子", 75, 8, 22000, 600, 8, 14000, 21),
        ("1人前100円！もやしの最強レシピ3選 #節約ごはん", 38, 3, 1750000, 99000, 1300, 31000, 9),
        ("キッチンの片付けをしました", 95, 10, 9000, 210, 4, 6000, 6),
        ("炊飯器に入れるだけ！丸ごとトマトご飯", 25, 1, 640000, 36000, 450, 2800, 11),
    ]
    rows = []
    for i, (title, sec, days, views, likes, com, subs, hour_utc) in enumerate(base):
        pub = (now - timedelta(days=days)).replace(hour=hour_utc, minute=0, second=0, microsecond=0)
        rows.append({
            "platform": "youtube", "id": f"demo{i}", "keyword": "サンプル", "url": "",
            "title": title, "description": "", "channel_id": f"c{i}", "channel": f"サンプル{i}",
            "published_at": pub.strftime("%Y-%m-%dT%H:%M:%SZ"), "duration_sec": sec,
            "views": views, "likes": likes, "comments": com, "followers": subs,
        })
    return rows


def collect(cfg: dict, session=None, now: datetime | None = None) -> tuple[list[dict], str]:
    """集めた動画と、出どころの説明（youtube / demo ＋ 手入力の件数）を返す。"""
    t = cfg["trends"]
    if t.get("youtube_api_key"):
        rows, source = fetch_youtube(cfg, session=session, now=now), "YouTube Data API"
    else:
        rows, source = demo_rows(now), "サンプル（架空のデータ。API キー未設定）"
    manual = load_manual(t.get("manual_csv", ""))
    if manual:
        source += f" ＋ 手入力 {len(manual)} 件"
    return rows + manual, source
