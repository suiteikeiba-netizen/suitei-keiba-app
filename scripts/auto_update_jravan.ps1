# 翠蹄の JRA-VAN 自動取り込み。日本時間の PC 時計で動かす。
# -Mode saturday-card    木曜 11:00。枠順確定前でも、公開済みの土曜出馬表と推奨印を保存
# -Mode sunday-card      金曜 11:00は枠順確定後の土曜と、その時点の日曜。土曜 11:00は日曜の確定分だけ
# -Mode saturday-results 土曜 18:00。土曜の確定成績と払戻
# -Mode sunday-results   日曜 18:00。日曜の確定成績と払戻、5年/10年の削除
# -Mode weights          土日 8:00 から 10 分おき。馬体重・馬場・取消・騎手変更を反映し、印を再計算する
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("saturday-card", "sunday-card", "saturday-results", "sunday-results", "weights")]
  [string]$Mode
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

function Coming([DayOfWeek]$day) {
  $today = (Get-Date).Date
  $delta = ([int]$day - [int]$today.DayOfWeek + 7) % 7
  return $today.AddDays($delta)
}

$today = (Get-Date).Date
switch ($Mode) {
  "saturday-card" {
    # 木曜 11:00 は枠順確定前。公開済みの土曜分だけを取り、確定枠は金曜 11:00 が上書きする。
    $raceFrom = Coming([DayOfWeek]::Saturday)
    $raceTo = $raceFrom
  }
  "sunday-card" {
    $sunday = Coming([DayOfWeek]::Sunday)
    if ($today.DayOfWeek -eq [DayOfWeek]::Saturday) {
      # 土曜 11:00。日曜の確定データだけ。土曜分は当日の 10 分おき更新に任せる。
      $raceFrom = $sunday
      $raceTo = $sunday
    } else {
      # 金曜 11:00 は枠順確定後。確定した土曜枠と、公開済みの日曜分を同じ実行で取る。
      $raceFrom = Coming([DayOfWeek]::Saturday)
      $raceTo = $sunday
    }
  }
  "saturday-results" {
    $raceFrom = Coming([DayOfWeek]::Saturday)
    $raceTo = $raceFrom
  }
  "sunday-results" {
    $raceFrom = Coming([DayOfWeek]::Sunday)
    $raceTo = $raceFrom
  }
  "weights" {
    $raceFrom = $today
    $raceTo = $today
  }
}
# 出馬表は開催日より前に公開される。取得開始をレース当日にすると、確定前の公開分を読み落とす。
$openFrom = if ($Mode -like "*-card") { $raceFrom.AddDays(-6).ToString("yyyyMMdd") } else { $today.ToString("yyyyMMdd") }
$pyArgs = @(
  "-3-32",
  "scripts\import_jravan.py",
  "--jvlink",
  "--open-from", $openFrom,
  "--from", $raceFrom.ToString("yyyyMMdd"),
  "--to", $raceTo.ToString("yyyyMMdd")
)
if ($Mode -eq "weights") { $pyArgs += "--weights" }
if ($Mode -like "*-card" -or $Mode -like "*-results") { $pyArgs += "--freeze" }
if ($Mode -eq "sunday-results") { $pyArgs += "--cleanup" }

Write-Host ("{0} 対象レース日 {1} から {2} 公開日 {3}" -f $Mode, $raceFrom.ToString("yyyyMMdd"), $raceTo.ToString("yyyyMMdd"), $openFrom)
& py @pyArgs
if ($LASTEXITCODE -ne 0) {
  Write-Host "32bit Python で失敗したため、通常の py で再実行します。"
  & py @($pyArgs | Where-Object { $_ -ne "-3-32" })
  exit $LASTEXITCODE
}
exit 0
