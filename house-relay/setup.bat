@echo off
chcp 65001 >nul
rem ハウス中継の自動起動とファイアウォールを登録します（右クリック→管理者として実行）
rem フォルダは C:\house-relay のように英数字の場所に置くと安全です
cd /d "%~dp0"
set "PYW="
for /f "delims=" %%i in ('where pyw 2^>nul') do if not defined PYW set "PYW=%%i"
if not defined PYW (
  echo Python が見つかりません。https://www.python.org/ から入れてください（インストール時に Add to PATH にチェック）。
  pause
  exit /b 1
)
if not exist config.json (
  echo config.json がありません。config.sample.json をコピーして名前を config.json にし、中身を入れてください。
  pause
  exit /b 1
)
netsh advfirewall firewall delete rule name="UECS-16520" >nul 2>nul
netsh advfirewall firewall add rule name="UECS-16520" dir=in action=allow protocol=UDP localport=16520 remoteip=localsubnet
schtasks /create /tn "HouseRelay" /tr "\"%PYW%\" -3 \"%~dp0relay.py\"" /sc onlogon /rl highest /f
schtasks /run /tn "HouseRelay"
echo.
echo 登録しました。5分ほど後に、このフォルダの relay.log に「送信OK」が出れば成功です。
pause
