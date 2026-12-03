"""1 回分の流れ: 集める → 傾向を数える → 台本 → 動画 → 投稿待ちフォルダへ"""
from __future__ import annotations
import json, os, re, time
from datetime import datetime

from . import analyze as an, render as rd, script as sc, trends as tr, voice as vo

QUEUE = "投稿待ち"
REPORT = "傾向レポート.html"
STATE = "作成済み.json"


def _safe(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|\s]+', "_", name).strip("_.")[:30] or "動画"


def load_state(out_dir: str) -> dict:
    p = os.path.join(out_dir, STATE)
    if os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    return {"titles": [], "count": 0}


def save_state(out_dir: str, state: dict) -> None:
    with open(os.path.join(out_dir, STATE), "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)


def post_text(s: dict, info: dict, cfg: dict) -> str:
    tags = " ".join("#" + t for t in s["hashtags"])
    checks = [s["check"]] if s.get("check") else []
    checks += ["内容に事実の誤り・言い過ぎがないか、動画を最後まで見て確かめる",
               "他の動画と同じ型ばかりになっていないか（量産型の繰り返しは収益化の対象外になります）"]
    if not info.get("own_backgrounds"):
        checks.append("背景が自動の色だけです。自分で撮った写真や動画を足すと、独自性も見栄えも上がります")
    if info.get("bgm"):
        checks.append(f"BGM「{info['bgm']}」の利用条件（商用利用・クレジット表記）を確かめる")
    else:
        checks.append("音がありません。投稿画面で各アプリが用意している音源を付けると見られやすくなります")
    if info.get("voiced"):
        checks.append("VOICEVOX の音声です。説明文にクレジット（例: VOICEVOX:ずんだもん）を入れる")
    return (f"■ 題名\n{s['title']}\n\n■ 説明文\n{s['description']}\n\n■ ハッシュタグ\n{tags}\n\n"
            f"■ 動画の長さ\n{info['seconds']} 秒\n\n■ 投稿前に確かめること\n"
            + "\n".join(f"・{c}" for c in checks) + "\n")


def run_once(cfg: dict, client=None, session=None, now: datetime | None = None, log=print) -> dict:
    out_dir = cfg["video"]["out_dir"]
    os.makedirs(os.path.join(out_dir, QUEUE), exist_ok=True)
    now = now or datetime.now()

    log("1/4 伸びている動画を集めています…")
    try:
        rows, source = tr.collect(cfg, session=session)
    except Exception as e:
        log(f"  集められませんでした（{e}）。サンプルで続けます")
        rows, source = tr.demo_rows(), "サンプル（架空のデータ。取得に失敗したため）"
    log(f"  {len(rows)} 本 ／ {source}")

    log("2/4 傾向を数えています…")
    analysis = an.analyze(rows, source)
    with open(os.path.join(out_dir, REPORT), "w", encoding="utf-8") as f:
        f.write(an.report_html(analysis))
    with open(os.path.join(out_dir, "trends.json"), "w", encoding="utf-8") as f:
        json.dump(analysis, f, ensure_ascii=False, indent=1)
    summary = an.summary_text(analysis)

    log("3/4 台本を書いています…")
    state = load_state(out_dir)
    n = int(cfg["script"]["per_run"])
    scripts, how = sc.generate(cfg, analysis, summary, state["titles"], n, client=client)
    log(f"  {len(scripts)} 本 ／ 方式: {how}")
    if not scripts:
        log(f"  作れる台本がありません。{cfg['script']['topics_csv']} にネタを書き足してください")

    speak = None
    vc = cfg["voice"]
    if vc.get("engine") == "voicevox":
        if vo.voicevox_available(vc["voicevox_url"]):
            speak = lambda text, path: vo.synth_voicevox(text, path, vc["voicevox_url"], int(vc["speaker"]))
        else:
            log("  VOICEVOX が起動していないため、字幕のみで作ります")

    log("4/4 動画にしています…")
    made = []
    for s in scripts:
        seq = state.get("count", 0) + 1
        folder = os.path.join(out_dir, QUEUE, f"{now:%Y%m%d}_{seq:03d}_{_safe(s['title'])}")
        os.makedirs(folder, exist_ok=True)
        info = rd.render(s, cfg, folder, seed=seq, speak=speak)
        with open(os.path.join(folder, "投稿文.txt"), "w", encoding="utf-8") as f:
            f.write(post_text(s, info, cfg))
        with open(os.path.join(folder, "script.json"), "w", encoding="utf-8") as f:
            json.dump(s, f, ensure_ascii=False, indent=1)
        state["count"] = seq
        state["titles"].append(s["title"])
        if s.get("topic"):
            state["titles"].append(s["topic"])
        save_state(out_dir, state)
        made.append({"title": s["title"], "folder": folder, **info})
        log(f"  ✔ {s['title']}（{info['seconds']} 秒）→ {folder}")
    return {"source": source, "how": how, "videos": made, "report": os.path.join(out_dir, REPORT)}


def loop(cfg_loader, sleep=time.sleep, log=print) -> None:
    """毎日 schedule.run_at の時刻に 1 回実行する。止めるときは Ctrl+C。"""
    last = None
    log("自動運転を始めます。この画面を開いたままにしてください（止めるときは Ctrl+C）")
    while True:
        cfg = cfg_loader()
        now = datetime.now()
        if now.strftime("%H:%M") >= cfg["schedule"]["run_at"] and last != now.date():
            last = now.date()
            try:
                run_once(cfg, log=log)
            except Exception as e:
                log(f"今日の実行は失敗しました: {e}")
        sleep(30)
