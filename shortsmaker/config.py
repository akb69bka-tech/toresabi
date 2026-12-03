"""設定ファイル（shorts_config.yaml）の読み書き"""
from __future__ import annotations
import copy, os
import yaml

CONFIG_FILE = "shorts_config.yaml"

CONFIG_TEMPLATE = """# ショート動画 自動生成 設定
# まずは channel.theme を自分のジャンルに書き換えてください。

channel:
  name: "わが家のごはん帖"          # 動画の上に出るチャンネル名
  theme: "家庭料理の時短ワザ"        # ジャンル。台本づくりの軸になります
  audience: "忙しい共働き・子育て世帯" # 誰に向けた動画か
  call_to_action: "保存してあとで試してね" # 最後の一言（自分のアプリや商品の案内に変えると収益につながります）

trends:
  youtube_api_key: ""               # YouTube Data API v3 のキー（空ならお試し用のサンプルで動きます）
  keywords: ["時短レシピ", "節約ごはん", "作り置き"]  # このことばで伸びているショートを集めます
  region: JP
  days: 14                          # 何日前までの動画を対象にするか
  per_keyword: 50                   # キーワードごとの取得本数（最大50）
  max_seconds: 180                  # これより長い動画は対象外（ショートは最長3分）
  manual_csv: trends_manual.csv     # Instagram / Facebook のリールを手で書き足す表（無くてもよい）

script:
  use_claude: true                  # true で Claude が企画と台本を書きます（要 Claude の認証）。使えなければ topics.csv の雛形方式に自動で切り替え
  model: claude-opus-5-5
  per_run: 2                        # 1回の実行で作る本数
  topics_csv: shorts_topics.csv     # 雛形方式で使うネタ帳（title,point1..point5）

voice:
  engine: none                      # none（字幕のみ） / voicevox（パソコンで VOICEVOX を起動しておく）
  voicevox_url: "http://127.0.0.1:50021"
  speaker: 3                        # VOICEVOX の話者番号（3 = ずんだもん ノーマル）

video:
  width: 1080
  height: 1920
  fps: 30
  font: ""                          # 日本語フォントのパス。空なら自動で探します
  assets_dir: shorts_assets         # backgrounds/ に画像、bgm/ に音楽を入れると使います
  out_dir: shorts_out

schedule:
  run_at: "06:30"                   # shorts.py loop で毎日この時刻に1回実行
"""

DEFAULTS = yaml.safe_load(CONFIG_TEMPLATE)


def _merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        elif v is not None:
            out[k] = v
    return out


def load_config(path: str = CONFIG_FILE) -> dict:
    """設定を読む。ファイルが無い・項目が欠けている場合は既定値で補う。"""
    user = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            user = yaml.safe_load(f) or {}
    return _merge(DEFAULTS, user)


def init_config(path: str = CONFIG_FILE) -> bool:
    """設定の雛形を書く。既にあれば何もしない。"""
    if os.path.exists(path):
        return False
    with open(path, "w", encoding="utf-8") as f:
        f.write(CONFIG_TEMPLATE)
    return True
