# 翠蹄の JRA-VAN 自動取り込み。日本時間の PC 時計で動かす。
# -Mode saturday-card    木曜 18:00。土曜の出馬表と推奨印を固定保存
# -Mode sunday-card      金曜 18:00。日曜の出馬表と推奨印を固定保存
# -Mode saturday-results 土曜 18:00。土曜の確定成績と払戻
# -Mode sunday-results   日曜 18:00。日曜の確定成績と払戻、5年/10年の削除
# -Mode weights          土日の日中。馬体重・馬場・取消・騎手変更を出馬表と印ログへ反映
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("saturday-card", "sunday-card", "saturday-results", "sunday-results", "weights")]
  [string]$Mode
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

function Coming([DayOfWeek]$day) {
  $today = Get-Date
  $delta = ([int]$day - [int]$today.DayOfWeek + 7) % 7
  return $today.AddDays($delta)
}

$target = switch ($Mode) {
  "saturday-card" { Coming([DayOfWeek]::Saturday) }
  "sunday-card" { Coming([DayOfWeek]::Sunday) }
  "saturday-results" { Coming([DayOfWeek]::Saturday) }
  "sunday-results" { Coming([DayOfWeek]::Sunday) }
  "weights" { Get-Date }
}
# 出馬表は開催日より前に公開される。取得開始をレース当日にすると、木曜時点の土曜カードを読み落とす。
$openFrom = if ($Mode -like "*-card") { $target.AddDays(-6).ToString("yyyyMMdd") } else { (Get-Date).ToString("yyyyMMdd") }
$raceDay = $target.ToString("yyyyMMdd")
$pyArgs = @(
  "-3-32",
  "scripts\import_jravan.py",
  "--jvlink",
  "--open-from", $openFrom,
  "--from", $raceDay,
  "--to", $raceDay
)
if ($Mode -eq "weights") { $pyArgs += "--weights" }
if ($Mode -like "*-card" -or $Mode -like "*-results") { $pyArgs += "--freeze" }
if ($Mode -eq "sunday-results") { $pyArgs += "--cleanup" }

Write-Host ("{0} 対象レース日 {1} 公開日 {2}" -f $Mode, $raceDay, $openFrom)
& py @pyArgs
if ($LASTEXITCODE -ne 0) {
  Write-Host "32bit Python で失敗したため、通常の py で再実行します。"
  & py @($pyArgs | Where-Object { $_ -ne "-3-32" })
  exit $LASTEXITCODE
}
exit 0
