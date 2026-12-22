#!/bin/bash
# macOS / Linux 用。ターミナルで: bash ショート動画.sh
cd "$(dirname "$0")"
command -v python3 >/dev/null || { echo "Python 3.11 以上を入れてください"; exit 1; }
[ -d .venv ] || python3 -m venv .venv
source .venv/bin/activate
pip install -q -r requirements-shorts.txt
python shorts.py init
python shorts.py run
echo "できた動画は shorts_out/投稿待ち、傾向は shorts_out/傾向レポート.html にあります"
