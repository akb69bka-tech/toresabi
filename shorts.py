#!/usr/bin/env python3
"""ショート動画 自動生成 コマンド

  python shorts.py init      設定（shorts_config.yaml）・ネタ帳・手入力表の雛形を作る
  python shorts.py trends    伸びている動画を集めて傾向レポートだけ作る
  python shorts.py run       1 回分を実行（集める → 傾向 → 台本 → 動画 → 投稿待ちフォルダ）
  python shorts.py loop      毎日 schedule.run_at の時刻に run を自動実行
"""
from __future__ import annotations
import argparse, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
for _st in (sys.stdout, sys.stderr):
    try:
        _st.reconfigure(encoding="utf-8")
    except Exception:
        pass
from shortsmaker import analyze, pipeline, script, trends
from shortsmaker.config import CONFIG_FILE, init_config, load_config


def cmd_init(cfg_path: str) -> None:
    made = []
    if init_config(cfg_path):
        made.append(cfg_path)
    cfg = load_config(cfg_path)
    for path, text in ((cfg["script"]["topics_csv"], script.TOPICS_EXAMPLE),
                       (cfg["trends"]["manual_csv"], "\n".join(trends.MANUAL_EXAMPLE) + "\n")):
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8-sig") as f:
                f.write(text)
            made.append(path)
    for sub in ("backgrounds", "bgm"):
        os.makedirs(os.path.join(cfg["video"]["assets_dir"], sub), exist_ok=True)
    print("作成: " + "、".join(made) if made else "雛形は既にあります")


def main() -> int:
    ap = argparse.ArgumentParser(description="ショート動画 自動生成")
    ap.add_argument("command", choices=["init", "trends", "run", "loop"])
    ap.add_argument("--config", default=CONFIG_FILE)
    a = ap.parse_args()

    if a.command == "init":
        cmd_init(a.config)
        return 0
    cfg = load_config(a.config)
    if a.command == "trends":
        rows, source = trends.collect(cfg)
        result = analyze.analyze(rows, source)
        os.makedirs(cfg["video"]["out_dir"], exist_ok=True)
        path = os.path.join(cfg["video"]["out_dir"], pipeline.REPORT)
        with open(path, "w", encoding="utf-8") as f:
            f.write(analyze.report_html(result))
        print(analyze.summary_text(result))
        print("\n" + "\n".join("※ " + n for n in result["notes"]))
        print(f"\nレポート: {path}")
    elif a.command == "run":
        r = pipeline.run_once(cfg)
        print(f"\n動画 {len(r['videos'])} 本を作りました。傾向レポート: {r['report']}")
        print("投稿は自動では行いません。投稿待ちフォルダの動画と「投稿文.txt」を確かめてから投稿してください。")
    elif a.command == "loop":
        try:
            pipeline.loop(lambda: load_config(a.config))
        except KeyboardInterrupt:
            print("\n止めました")
    return 0


if __name__ == "__main__":
    sys.exit(main())
