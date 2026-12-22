@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ショート動画 自動生成
where python >nul 2>nul || (echo Python が見つかりません。https://www.python.org/downloads/ から 3.11 以上を入れて「Add python.exe to PATH」にチェックしてください & pause & exit /b 1)
if not exist .venv (echo 初回準備中... & python -m venv .venv)
call .venv\Scripts\activate.bat
pip install -q -r requirements-shorts.txt
python shorts.py init
python shorts.py run
if exist "shorts_out\傾向レポート.html" start "" "shorts_out\傾向レポート.html"
if exist "shorts_out\投稿待ち" start "" "shorts_out\投稿待ち"
pause
