"""企画と台本づくり

- Claude 方式: 傾向の要約とチャンネルの設定を渡し、企画から台本までを書かせる
- 雛形方式: Claude が使えないとき。ネタ帳（shorts_topics.csv）の要点を決まった型に流し込む

どちらも「伸びている動画の型（つかみ・長さ・題名の形）」だけを借り、中身は自分のチャンネルの
オリジナルにします。他人の動画の題名や内容の写しは作りません。
"""
from __future__ import annotations
import csv, json, os, re

MAX_CAPTION = 34   # 画面に出す1場面の文字数の上限
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"}

SCHEMA = {
    "type": "object",
    "properties": {
        "scripts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "投稿の題名（30文字前後）"},
                    "scenes": {
                        "type": "array",
                        "description": "場面の並び。最初がつかみ、最後が締めの一言",
                        "items": {
                            "type": "object",
                            "properties": {
                                "caption": {"type": "string", "description": "画面に大きく出す文字"},
                                "narration": {"type": "string", "description": "読み上げる文（話しことば）"},
                            },
                            "required": ["caption", "narration"],
                            "additionalProperties": False,
                        },
                    },
                    "description": {"type": "string", "description": "投稿の説明文（2〜3行）"},
                    "hashtags": {"type": "array", "items": {"type": "string"}},
                    "check": {"type": "string", "description": "投稿前に人が確かめるべき点（事実関係など）"},
                },
                "required": ["title", "scenes", "description", "hashtags", "check"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["scripts"],
    "additionalProperties": False,
}

SYSTEM = """あなたは縦型ショート動画の構成作家です。チャンネルの持ち主に代わって、企画と台本を書きます。

この台本は、文字と読み上げだけの動画（背景の上に字幕が場面ごとに切り替わる形式）に自動で変換されます。
映像での実演はできないので、ことばだけで伝わる内容にしてください。

台本の形:
- 5〜7場面。1場面の画面の文字（caption）は34文字まで、読み上げ（narration）は1〜2文。全体で25〜40秒ほど。
- 最初の場面は、見る人が指を止める「つかみ」。最後の場面は、指定された締めの一言。
- 題名は、渡された傾向のうち効いていそうな型を借りる。ただし他人の動画の題名や内容を写さない。借りるのは型だけで、中身はこのチャンネルのオリジナルにする。

内容について:
- 雑学・豆知識では、俗説や諸説あるものを事実として言い切らない。裏の取れる定説だけを扱う。
- 広く知られていて確かなことだけを書く。確信のない数字・効能・健康や金銭に関わる断定は書かない。大げさな題名で中身が伴わない「釣り」はしない。そういう動画は見る人の信頼とチャンネルの収益化の両方を失います。
- 同じ型の量産は収益化の審査で不利になるので、企画ごとに切り口（手順・比較・失敗例・理由の解説など）を変える。
- 「既に作った題名」と重なる企画は避ける。
- check には、持ち主が投稿前に自分で確かめるべき点を具体的に書く（例: どの事実を、どんな資料や検索語で確かめるか）。"""


def _clean(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def normalize(sc: dict) -> dict | None:
    """台本を動画化できる形に整える。場面が足りなければ None。"""
    scenes = []
    for s in sc.get("scenes") or []:
        cap = _clean(s.get("caption"))
        if not cap:
            continue
        if len(cap) > MAX_CAPTION:
            cap = cap[:MAX_CAPTION - 1] + "…"
        scenes.append({"caption": cap, "narration": _clean(s.get("narration")) or cap})
    title = _clean(sc.get("title"))
    if not title or len(scenes) < 3:
        return None
    tags = []
    for t in sc.get("hashtags") or []:
        t = _clean(t).lstrip("#＃").replace(" ", "")
        if t and t not in tags:
            tags.append(t)
    return {"title": title, "scenes": scenes[:8], "description": str(sc.get("description") or "").strip(),
            "hashtags": tags[:8], "check": _clean(sc.get("check"))}


def build_prompt(cfg: dict, trend_summary: str, used_titles: list[str], n: int) -> str:
    ch = cfg["channel"]
    used = "\n".join(f"- {t}" for t in used_titles[-40:]) or "（まだありません）"
    return (
        f"チャンネル名: {ch['name']}\nジャンル: {ch['theme']}\n見てほしい人: {ch['audience']}\n"
        f"締めの一言: {ch['call_to_action']}\n\n"
        f"いま伸びているショート動画の傾向:\n{trend_summary}\n\n"
        f"既に作った題名:\n{used}\n\n"
        f"このチャンネル向けの企画と台本を {n} 本、書いてください。"
    )


def generate_with_claude(cfg: dict, trend_summary: str, used_titles: list[str], n: int, client=None) -> list[dict]:
    """Claude に企画と台本を書かせる。失敗は例外で知らせる。"""
    import anthropic
    client = client or anthropic.Anthropic()
    model = cfg["script"]["model"]
    kwargs = dict(
        model=model, max_tokens=16000, system=SYSTEM,
        messages=[{"role": "user", "content": build_prompt(cfg, trend_summary, used_titles, n)}],
        output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
    )
    if model in FALLBACK_MODELS:
        # 安全上の理由で断られたとき、同じ依頼を別のモデルで自動的にやり直す設定
        resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
    else:
        resp = client.messages.create(**kwargs)
    if resp.stop_reason == "refusal":
        raise RuntimeError("Claude がこの依頼を断りました（ジャンルの設定を見直してください）")
    if resp.stop_reason == "max_tokens":
        raise RuntimeError("Claude の返答が途中で切れました")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    data = json.loads(text)
    out = [s for s in (normalize(x) for x in data.get("scripts", [])) if s]
    if not out:
        raise RuntimeError("Claude の返答に使える台本がありませんでした")
    return out[:n]


TOPICS_EXAMPLE = """# ネタ帳。1行が動画1本。要点は自分で資料に当たって確かめたことを書いてください。
title,point1,point2,point3,point4,point5
シロクマの肌は実は黒い,白く見える毛は実は透明,毛の中は空洞になっている,光が散らばって白く見える,毛の下の肌は黒い,
タコには心臓が3つある,全身に血を送る心臓が1つ,えらに血を送る心臓が2つ,血の色は青い,銅をふくむ成分で酸素を運ぶため,
バナナは植物学ではベリーの仲間,ベリーは1つの子房からできる実のこと,バナナはこの条件に当てはまる,イチゴは当てはまらない,イチゴの赤い部分は花の土台,
"""


def load_topics(path: str) -> list[dict]:
    if not path or not os.path.exists(path):
        return []
    with open(path, encoding="utf-8-sig", newline="") as f:
        lines = [ln for ln in f if ln.strip() and not ln.lstrip().startswith("#")]
    topics = []
    for r in csv.DictReader(lines):
        title = _clean(r.get("title"))
        points = [_clean(r.get(f"point{i}")) for i in range(1, 6)]
        points = [p for p in points if p]
        if title and len(points) >= 2:
            topics.append({"title": title, "points": points})
    return topics


def _title(title: str, analysis: dict | None) -> str:
    """傾向で上位に多い題名の型を1つ借りる（当てはまる型が無ければそのまま）。"""
    feats = [f["name"] for f in (analysis or {}).get("title_features", [])
             if f.get("top") and (f["top"] - (f.get("rest") or 0)) > 0]
    first = feats[0] if feats else ""
    if first.startswith("【】"):
        return f"【保存版】{title}"
    if first.startswith("疑問形"):
        return f"{title}、知ってる？"
    if first.startswith("損"):
        return f"知らないと損！{title}"
    if first.startswith("！"):
        return f"{title}！"
    return title


def generate_from_topics(cfg: dict, analysis: dict | None, used_titles: list[str], n: int) -> list[dict]:
    """ネタ帳から、まだ使っていないものを n 本、型に流し込む。"""
    ch = cfg["channel"]
    used = set(used_titles)
    out = []
    for t in load_topics(cfg["script"]["topics_csv"]):
        full_title = _title(t["title"], analysis)
        if t["title"] in used or full_title in used:
            continue
        scenes = [{"caption": full_title, "narration": f"{t['title']}を紹介します。"}]
        for i, p in enumerate(t["points"], 1):
            scenes.append({"caption": f"{i}. {p}", "narration": p + "。"})
        scenes.append({"caption": ch["call_to_action"], "narration": ch["call_to_action"] + "。"})
        tags = [w for w, _ in (analysis or {}).get("hashtags", [])][:4] or [ch["theme"].replace(" ", "")]
        sc = normalize({
            "title": full_title, "scenes": scenes,
            "description": f"{t['title']}を短くまとめました。\n{ch['call_to_action']}",
            "hashtags": tags + ["Shorts"],
            "check": "要点はネタ帳に書いた内容そのままです。事実関係と表現を投稿前に確かめてください。",
        })
        if sc:
            sc["topic"] = t["title"]
            out.append(sc)
        if len(out) >= n:
            break
    return out


def generate(cfg: dict, analysis: dict | None, trend_summary: str, used_titles: list[str],
             n: int, client=None) -> tuple[list[dict], str]:
    """台本と、どの方式で作ったかの説明を返す。"""
    if cfg["script"].get("use_claude"):
        try:
            import anthropic
        except ImportError:
            anthropic = None
            why = "anthropic が入っていません（pip install anthropic）"
        if anthropic:
            try:
                return generate_with_claude(cfg, trend_summary, used_titles, n, client=client), "Claude"
            except anthropic.AuthenticationError:
                why = "Claude の認証に失敗しました"
            except anthropic.RateLimitError:
                why = "Claude の利用上限に達しています"
            except anthropic.APIStatusError as e:
                why = f"Claude API エラー（{e.status_code}）"
            except anthropic.APIConnectionError:
                why = "Claude に接続できません"
            except anthropic.AnthropicError as e:
                why = f"Claude を使えません（{str(e)[:80]}）"
            except TypeError:   # 認証情報が1つも無いとき、SDK はこの例外を出す
                why = "Claude の認証が未設定です"
            except (RuntimeError, ValueError) as e:
                why = str(e)
        return generate_from_topics(cfg, analysis, used_titles, n), f"雛形（{why}）"
    return generate_from_topics(cfg, analysis, used_titles, n), "雛形"
