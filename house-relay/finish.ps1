# ===== ハウス中継の仕上げ：送り先URLを入れて、つながるか確かめて、動かし直す（管理者の PowerShell に全部貼り付け） =====
& {
$dir = 'C:\house-relay'
if (-not (Test-Path "$dir\relay.py") -or -not (Test-Path "$dir\config.json")) { Write-Host '先に install.ps1 を貼り付けて実行してください（C:\house-relay がまだありません）。' -ForegroundColor Red; return }
$utf8 = New-Object System.Text.UTF8Encoding $false
$cfg = [IO.File]::ReadAllText("$dir\config.json", $utf8) | ConvertFrom-Json
$url = (Read-Host '受付の「デプロイを管理」にある …/exec の URL を貼って Enter').Trim()
if ($url -notmatch '^https://script\.google\.com/macros/s/[^/]+/exec$') { Write-Host 'URL の形が違います（https://script.google.com/macros/s/…/exec）。' -ForegroundColor Red; return }
if ($url -like '*AKfycby6wlHbuSgFKSuk16ialzQUMezD8dxWg2iH38umahK*') { Write-Host 'それは今のアプリ（グラフの画面）の URL です。受付の新しい URL を貼ってください。' -ForegroundColor Red; return }

# 空のデータで試す（シートには何も書かない）
try {
  $body = @{ key = $cfg.key; rows = @() } | ConvertTo-Json
  $res = Invoke-RestMethod -Uri $url -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json' -TimeoutSec 60
} catch { Write-Host "つながりませんでした: $($_.Exception.Message)" -ForegroundColor Red; return }
if (-not $res.ok) {
  if ($res.error -eq 'unauthorized') { Write-Host 'アクセスキーが違います。「設定」シート B1 の値を確認してください。' -ForegroundColor Red }
  else { Write-Host "受付が断りました: $($res.error)" -ForegroundColor Red }
  return
}
Write-Host 'OK：受付につながり、アクセスキーも合っています。' -ForegroundColor Green

$cfg.post_url = $url
[IO.File]::WriteAllText("$dir\config.json", ($cfg | ConvertTo-Json -Depth 5), $utf8)
try { Stop-ScheduledTask -TaskName 'HouseRelay' -ErrorAction SilentlyContinue } catch {}
Start-ScheduledTask -TaskName 'HouseRelay'
Write-Host '中継を動かし直しました。最初の送信を待っています（約40秒）…' -ForegroundColor Cyan
Start-Sleep -Seconds 40
Get-Content "$dir\relay.log" -Tail 5
Write-Host '最後に「送信OK」が出ていれば完成です。' -ForegroundColor Green
}
