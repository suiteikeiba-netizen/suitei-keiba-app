# 初回公開後に表示された workers.dev のURLを .env.local の事前計算向け設定へ書き込む。
param(
  [Parameter(Mandatory = $true)]
  [string]$SiteUrl
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$path = Join-Path $root ".env.local"
$url = $SiteUrl.Trim().TrimEnd("/")
if (-not (Test-Path $path)) { throw ".env.local がありません。" }

function Set-Or-AddLine([string[]]$lines, [string]$name, [string]$value) {
  $prefix = "$name="
  $out = New-Object System.Collections.Generic.List[string]
  $done = $false
  foreach ($line in $lines) {
    if ($line.StartsWith("$name=")) {
      $out.Add("$prefix$value")
      $done = $true
    } else {
      $out.Add($line)
    }
  }
  if (-not $done) {
    $out.Add("$prefix$value")
  }
  return $out.ToArray()
}

$lines = Get-Content -Path $path -Encoding UTF8
$lines = Set-Or-AddLine $lines "WARMUP_SITE_URL" $url
$lines = Set-Or-AddLine $lines "NEXT_PUBLIC_SITE_URL" $url
[System.IO.File]::WriteAllLines($path, $lines, [System.Text.UTF8Encoding]::new($false))
Write-Host "WARMUP_SITE_URL / NEXT_PUBLIC_SITE_URL を $url に更新しました。"