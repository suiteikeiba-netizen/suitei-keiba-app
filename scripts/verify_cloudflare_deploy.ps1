# 新公開URLの裏側通信を自動点検（ブラウザは使わない）
param(
  [Parameter(Mandatory = $true)]
  [string]$Site
)
$ErrorActionPreference = "Stop"
$base = $Site.Trim().TrimEnd("/")
$lv = "lv=6"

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
  return @{ Status = [int]$res.StatusCode; Body = ($text | ConvertFrom-Json) }
}

Write-Host "点検先: $base"

$board = Get-Json "/api/card?part=board&$lv"
Write-Host "出走一覧: HTTP $($board.Status)"
$raceId = $null
foreach ($race in @($board.Body.races)) {
  if ($race.id -and "$($race.id)".Contains("|")) { $raceId = "$($race.id)"; break }
}
if (-not $raceId) { throw "出走一覧からレースが取得できませんでした。" }
$enc = [Uri]::EscapeDataString($raceId)

$race = Get-Json "/api/card?part=race&race=$enc&fast=1&$lv" 90
Write-Host "出走表+AI: HTTP $($race.Status) race=$raceId"
$hasAi = $false
$hasBase = $false
$hasWeight = $false
if ($race.Body.aiPrediction) { $hasAi = $true }
foreach ($h in @($race.Body.horses)) {
  if ($h.suiteiBaseScore -ne $null) { $hasBase = $true }
  if ($h.aiWinProb -ne $null -or $h.expectedRoi -ne $null) { $hasAi = $true }
  if ($h.bodyWeight -ne $null -and "$($h.bodyWeight)" -ne "" -and "$($h.bodyWeight)" -ne "0") { $hasWeight = $true }
}
if (-not $hasAi) { throw "人工知能の予想または期待値が出走表応答に含まれていません。" }
if (-not $hasBase) { throw "基準指数が出走表応答に含まれていません。" }
if (-not $hasWeight) { Write-Host "注意: 馬体重が未入力のレースの可能性（当日更新前）" }

$stat = Get-Json "/api/card?part=stat&race=$enc&$lv" 90
Write-Host "成績・払戻参照: HTTP $($stat.Status)"
if ($stat.Body.payouts -or $stat.Body.winPayouts -or $stat.Body.referenceCount) {
  Write-Host "払戻・統計参照: OK"
}

$spot = Get-Json "/api/card?part=spotlight&$lv" 90
Write-Host "注目馬10選: HTTP $($spot.Status)"
if (-not $spot.Body.items -and -not $spot.Body.spotlight) {
  throw "注目馬10選の応答が空です。"
}

Write-Host "点検OK"