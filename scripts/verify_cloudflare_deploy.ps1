# 新公開URLの裏側通信を自動点検（ブラウザは使わない）
param(
  [Parameter(Mandatory = $true)]
  [string]$Site
)
$ErrorActionPreference = "Stop"
$base = $Site.Trim().TrimEnd("/")
$lv = "lv=10"
$today = (Get-Date).ToString("yyyy-MM-dd")

function Get-Json([string]$Path, [int]$TimeoutSec = 120) {
  $uri = "$base$Path"
  $req = [System.Net.HttpWebRequest]::Create($uri)
  $req.Method = "GET"
  $req.Accept = "application/json"
  $req.Timeout = $TimeoutSec * 1000
  $req.ReadWriteTimeout = $TimeoutSec * 1000
  $req.UserAgent = "suitei-cf-verify/1.0"
  $res = $req.GetResponse()
  try {
    $reader = New-Object System.IO.StreamReader($res.GetResponseStream(), [System.Text.UTF8Encoding]::new($false))
    try { $text = $reader.ReadToEnd() } finally { $reader.Close() }
  } finally {
    $res.Close()
  }
  return @{ Status = [int]$res.StatusCode; Body = ($text | ConvertFrom-Json); Raw = $text }
}

function Get-Status([string]$Path, [int]$TimeoutSec = 120) {
  $uri = "$base$Path"
  $req = [System.Net.HttpWebRequest]::Create($uri)
  $req.Method = "GET"
  $req.Timeout = $TimeoutSec * 1000
  $req.ReadWriteTimeout = $TimeoutSec * 1000
  $req.UserAgent = "suitei-cf-verify/1.0"
  $res = $req.GetResponse()
  try { return [int]$res.StatusCode } finally { $res.Close() }
}

Write-Host "点検先: $base"

$homeStatus = Get-Status "/" 90
Write-Host "トップ画面: HTTP $homeStatus"
if ($homeStatus -lt 200 -or $homeStatus -ge 400) { throw "トップ画面がエラー（HTTP $homeStatus）です。" }

$board = Get-Json "/api/card?part=board&$lv"
Write-Host "出走一覧: HTTP $($board.Status)"
$raceId = $null
foreach ($race in @($board.Body.races)) {
  if (-not $race.id) { continue }
  $id = "$($race.id)"
  if (-not $id.Contains("|")) { continue }
  if ($id.StartsWith("$today|")) { $raceId = $id; break }
}
if (-not $raceId) {
  foreach ($race in @($board.Body.races)) {
    if ($race.id -and "$($race.id)".Contains("|")) { $raceId = "$($race.id)"; break }
  }
}
if (-not $raceId) { throw "出走一覧からレースが取得できませんでした。" }
$enc = [Uri]::EscapeDataString($raceId)

$race = Get-Json "/api/card?part=race&race=$enc&fast=1&$lv" 90
Write-Host "出走表+AI: HTTP $($race.Status) race=$raceId"
$hasAi = $false
$hasBase = $false
$hasMarks = $false
$hasWeight = $false
$hasScorePts = $false

if ($race.Body.aiPrediction -and $race.Body.aiPrediction.horses) { $hasAi = $true }
if ($race.Body.analysis -and $race.Body.analysis.forecast -and $race.Body.analysis.forecast.marks) { $hasMarks = $true }
if ($race.Body.analysis -and $race.Body.analysis.evaluated) {
  foreach ($e in @($race.Body.analysis.evaluated)) {
    if ($e.totalScore -ne $null -or $e.score -ne $null) { $hasScorePts = $true; break }
  }
}

$horses = @()
if ($race.Body.race -and $race.Body.race.horses) { $horses = @($race.Body.race.horses) }
foreach ($h in $horses) {
  if ($h.suiteiBaseScore -ne $null) { $hasBase = $true }
}
foreach ($h in @($race.Body.aiPrediction.horses)) {
  if ($h.suiteiBaseScore -ne $null) { $hasBase = $true }
  if ($h.aiWinProb -ne $null -or $h.expectedRoi -ne $null -or $h.winProb -ne $null) { $hasAi = $true }
  if ($h.bodyWeight -ne $null -and "$($h.bodyWeight)" -ne "" -and "$($h.bodyWeight)" -ne "0") { $hasWeight = $true }
}
foreach ($h in $horses) {
  if ($h.bodyWeight -ne $null -and "$($h.bodyWeight)" -ne "" -and "$($h.bodyWeight)" -ne "0") { $hasWeight = $true }
}

if (-not $hasAi) { throw "人工知能の予想または期待値が出走表応答に含まれていません。" }
if (-not $hasBase) { throw "基準指数が出走表応答に含まれていません。" }
if (-not $hasMarks) { throw "印が出走表応答に含まれていません。" }
if (-not $hasScorePts) { Write-Host "注意: 15項目点数の塊が薄い（計算途中の可能性）" }
if (-not $hasWeight) { Write-Host "注意: 馬体重が未入力のレースの可能性（当日更新前）" }

$stat = Get-Json "/api/card?part=stat&race=$enc&$lv" 90
Write-Host "成績・払戻参照: HTTP $($stat.Status)"
$hasPayout = $false
if ($stat.Body.statBoard -and $stat.Body.statBoard.payouts) { $hasPayout = $true }
if ($race.Body.race -and $race.Body.race.payouts) { $hasPayout = $true }
if ($race.Body.race -and $race.Body.race.results) { $hasPayout = $true }
if ($hasPayout) {
  Write-Host "払戻・成績: OK"
} else {
  Write-Host "注意: 本日レースは未確定のため払戻は空の可能性（応答自体は正常）"
}

$spot = Get-Json "/api/card?part=spotlight&$lv" 90
Write-Host "注目馬10選: HTTP $($spot.Status)"
$pickCount = 0
foreach ($day in @($spot.Body.days)) {
  foreach ($p in @($day.picks)) { $pickCount++ }
}
if ($pickCount -eq 0 -and $spot.Body.oddsPending -ne $true) {
  throw "注目馬10選の応答に馬が含まれていません。"
}
if ($pickCount -gt 0) { Write-Host "注目馬10選: ${pickCount}件" }

Write-Host "点検OK"