# 新月額5ドル公開サーバーへ初回・再公開する。本番（従来の公開先）には触れない。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy_cloudflare.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

function Read-DotEnvValue([string]$name) {
  $path = Join-Path $root ".env.local"
  if (-not (Test-Path $path)) { return "" }
  foreach ($line in Get-Content -Path $path -Encoding UTF8) {
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0 -or $trimmed.StartsWith("#")) { continue }
    $eq = $trimmed.IndexOf("=")
    if ($eq -lt 1) { continue }
    if ($trimmed.Substring(0, $eq).Trim() -ne $name) { continue }
    $value = $trimmed.Substring($eq + 1).Trim()
    if ($value.Length -ge 2) {
      $quote = $value.Substring(0, 1)
      if (($quote -eq '"' -or $quote -eq "'") -and $value.EndsWith($quote)) {
        $value = $value.Substring(1, $value.Length - 2)
      }
    }
    return $value.Trim()
  }
  return ""
}

$pubUrl = Read-DotEnvValue "NEXT_PUBLIC_SUPABASE_URL"
$pubKey = Read-DotEnvValue "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
if (-not $pubKey) { $pubKey = Read-DotEnvValue "NEXT_PUBLIC_SUPABASE_ANON_KEY" }
$svcKey = Read-DotEnvValue "SUPABASE_SERVICE_ROLE_KEY"
$blogKey = Read-DotEnvValue "BLOG_ADMIN_PASSWORD"

if (-not $pubUrl -or -not $pubKey -or -not $svcKey) {
  throw ".env.local に NEXT_PUBLIC_SUPABASE_URL / 公開用鍵 / SUPABASE_SERVICE_ROLE_KEY が必要です。"
}
if (-not $blogKey) {
  throw ".env.local に BLOG_ADMIN_PASSWORD（ブログ管理画面のログイン用）が必要です。"
}
if (-not $env:CLOUDFLARE_API_TOKEN) {
  $who = npx wrangler whoami 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw @"
新サーバーへ公開するには、次のどちらかが必要です。
  1) パソコンで npx wrangler login を実行して契約アカウントへログインする
  2) 契約アカウントのAPIトークンを CLOUDFLARE_API_TOKEN 環境変数に設定する
"@
  }
}

Write-Host "公開用設定を新サーバーへ登録します（秘密鍵は画面に出しません）..."
$svcKey | npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
$blogKey | npx wrangler secret put BLOG_ADMIN_PASSWORD
# 画面に見える接続先はビルド時に .env.local から埋め込み済み。裏側読み取り用に実行時環境へも登録する。
$pubUrl | npx wrangler secret put NEXT_PUBLIC_SUPABASE_URL
$pubKey | npx wrangler secret put NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

$siteUrl = Read-DotEnvValue "NEXT_PUBLIC_SITE_URL"
if (-not $siteUrl) { $siteUrl = "https://suitei-keiba.jp" }
$fallbackSite = "https://suitei-keiba-app.suitei-keiba.workers.dev"
& (Join-Path $PSScriptRoot "cloudflare_set_site_url.ps1") -SiteUrl $siteUrl

Write-Host "画面プログラムを新サーバー向けに変換して公開します..."
npm run build:cf
if ($LASTEXITCODE -ne 0) { throw "build:cf に失敗しました。" }

npx opennextjs-cloudflare deploy
if ($LASTEXITCODE -ne 0) { throw "deploy に失敗しました。" }

Write-Host "公開後の高速キャッシュを温めます..."
$env:WARMUP_SITE_URL = $siteUrl
npx --yes tsx scripts/post-deploy-warmup.ts
if ($LASTEXITCODE -ne 0) {
  $env:WARMUP_SITE_URL = $fallbackSite
  npx --yes tsx scripts/post-deploy-warmup.ts
}
Remove-Item Env:WARMUP_SITE_URL -ErrorAction SilentlyContinue

$verify = Join-Path $PSScriptRoot "verify_cloudflare_deploy.ps1"
$verifyOk = $false
try {
  & $verify -Site $siteUrl
  if ($LASTEXITCODE -eq 0) { $verifyOk = $true }
} catch {
  Write-Host "注意: 本番ドメイン ($siteUrl) の点検に失敗しました。仮URLで再点検します。"
}
if (-not $verifyOk) {
  & $verify -Site $fallbackSite
  if ($LASTEXITCODE -ne 0) { throw "公開後の自動点検に失敗しました。" }
  Write-Host "本番ドメインは未接続の可能性があります。仮URLで点検OK: $fallbackSite"
}

Write-Host "公開完了: $siteUrl（仮URL: $fallbackSite）"