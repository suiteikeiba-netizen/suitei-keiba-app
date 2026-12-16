# 翠蹄の JRA-VAN 自動取り込み。日本時間の PC 時計で動かす。
# -Mode saturday-card    土曜分のみ取得したいときの手動用
# -Mode sunday-card      木曜 17:00は出走確定後の土日両日（枠順確定前）、金曜 11:00は枠順確定後の土曜と日曜、土曜 11:00は日曜確定分だけ
# -Mode saturday-results 土曜 18:00。土曜の確定成績と払戻
# -Mode sunday-results   日曜 18:00。日曜の確定成績と払戻、5年/10年の削除
# -Mode weights          土日 8:00 から 10 分おき。馬体重・馬場・取消・騎手変更を反映し、印を再計算する
# -Mode preview-odds     金曜 18:40 以降は土曜、土曜 19:40 以降は日曜の単勝オッズだけを反映する
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("saturday-card", "sunday-card", "saturday-results", "sunday-results", "weights", "preview-odds")]
  [string]$Mode,
  [switch]$SkipAiInference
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
      # 木曜 17:00（出走確定後・枠順確定前）および金曜 11:00（土曜枠順確定後）は、土日両日分を同じ実行で取る。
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
  "preview-odds" {
    # 土曜のオッズは金曜18:30、日曜のオッズは土曜19:30に発売が始まる。昼の出馬表取り込みではまだ無い。
    if ($today.DayOfWeek -eq [DayOfWeek]::Friday) {
      $raceFrom = Coming([DayOfWeek]::Saturday)
    } elseif ($today.DayOfWeek -eq [DayOfWeek]::Saturday) {
      $raceFrom = Coming([DayOfWeek]::Sunday)
    } else {
      $raceFrom = $today
    }
    $raceTo = $raceFrom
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
if ($Mode -eq "weights") {
  $pyArgs += "--weights"
  if (-not $SkipAiInference) { $pyArgs += "--skip-freeze" }
}
if ($Mode -eq "preview-odds") {
  # オッズだけを足す。出馬表の取り直しや印の固定はしない。
  $pyArgs += "--weights"
  $pyArgs += "--skip-freeze"
}
if ($Mode -like "*-card") {
  if ($SkipAiInference) { $pyArgs += "--freeze" } else { $pyArgs += "--skip-freeze" }
}
if ($Mode -like "*-results") { $pyArgs += "--freeze" }
if ($Mode -eq "sunday-results") { $pyArgs += "--cleanup" }

Write-Host ("{0} 対象レース日 {1} から {2} 公開日 {3}" -f $Mode, $raceFrom.ToString("yyyyMMdd"), $raceTo.ToString("yyyyMMdd"), $openFrom)

# タスクスケジューラにはウィンドウが無い。Python の出力はログへ残し、
# 権限エラーで別の JV-Link を起動しない。
$env:PYTHONUNBUFFERED = "1"
$env:PYTHONIOENCODING = "utf-8"
$logDir = Join-Path $env:LOCALAPPDATA "suitei-keiba"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "jvlink.log"
$lockFile = Join-Path $logDir "jvlink.lock"

# 10分間隔の速報更新が前回実行と重複して JV-Link COM 競合を起こすのを防ぐ排他ロック
if ($Mode -eq "weights" -or $Mode -eq "preview-odds") {
  if (Test-Path $lockFile) {
    try {
      $lockInfo = Get-Content -Path $lockFile -Raw -ErrorAction SilentlyContinue
      $lockPid = 0
      if ($lockInfo -match "PID=(\d+)") { $lockPid = [int]$Matches[1] }
      $lockAgeMin = ((Get-Date) - (Get-Item $lockFile).LastWriteTime).TotalMinutes
      $alive = ($lockPid -gt 0) -and ($null -ne (Get-Process -Id $lockPid -ErrorAction SilentlyContinue))
      if ($alive -and $lockAgeMin -lt 15) {
        $skipMsg = "---- {0:yyyy-MM-dd HH:mm:ss} {1} ----`r`n前回の更新処理（PID={2}・経過{3:N1}分）が稼働中のため重複実行をスキップしました。`r`n" -f (Get-Date), $Mode, $lockPid, $lockAgeMin
        Write-Host $skipMsg.Trim()
        [System.IO.File]::AppendAllText($log, $skipMsg, [System.Text.UTF8Encoding]::new($false))
        exit 0
      }
    } catch {
      # 古いロックファイルは無視して上書き取得する
    }
  }
  Set-Content -Path $lockFile -Value ("PID={0};MODE={1};AT={2:yyyy-MM-dd HH:mm:ss}" -f $PID, $Mode, (Get-Date)) -Encoding UTF8 -ErrorAction SilentlyContinue
}

$stamp = "---- {0:yyyy-MM-dd HH:mm:ss} {1} ----`r`n{2}`r`n" -f (Get-Date), $Mode, ("{0} 対象レース日 {1} から {2} 公開日 {3}" -f $Mode, $raceFrom.ToString("yyyyMMdd"), $raceTo.ToString("yyyyMMdd"), $openFrom)
[System.IO.File]::AppendAllText($log, $stamp, [System.Text.UTF8Encoding]::new($false))

function Invoke-JvImport([string[]]$Arguments) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $quoted = ($Arguments | ForEach-Object {
    if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
  }) -join " "
  cmd /c "chcp 65001 >nul & py $quoted >> `"$log`" 2>&1"
  $code = $LASTEXITCODE
  $ErrorActionPreference = $previous
  if ($null -eq $code) { return 1 }
  return $code
}

$code = Invoke-JvImport $pyArgs
if ($code -ne 0) {
  $tail = @(Get-Content -Path $log -Tail 40 -ErrorAction SilentlyContinue) -join "`n"
  # 32bit が起動できないときだけ再実行する。権限エラーで二本目を起動すると JV-Link が止まる。
  if ($tail -match "No suitable Python runtime|pywin32|指定された Python") {
    Write-Host "32bit Python で失敗したため、通常の py で再実行します。"
    Add-Content -Path $log -Value "32bit Python で失敗したため、通常の py で再実行します。"
    $code = Invoke-JvImport @($pyArgs | Where-Object { $_ -ne "-3-32" })
  }
}

if ($code -eq 0 -and -not $SkipAiInference -and ($Mode -like "*-card" -or $Mode -eq "weights")) {
  $mlPy = Join-Path $root "ml\.venv\Scripts\python.exe"
  $mlScript = Join-Path $root "ml\predict_upcoming.py"
  $woExtract = Join-Path $root "ml\extract_jravan_history.py"
  $woPrepare = Join-Path $root "ml\prepare_training_data.py"
  if ($Mode -like "*-card" -and (Test-Path $woExtract) -and (Test-Path $woPrepare) -and (Test-Path $mlPy)) {
    Write-Host "最新のJRA-VAN調教データ（坂路・ウッド）を取り込みます..."
    [System.IO.File]::AppendAllText($log, "---- Workout Refresh ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
    $prevErrWo = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    cmd /c "chcp 65001 >nul & py -3-32 `"$woExtract`" --mode workouts >> `"$log`" 2>&1"
    if ($LASTEXITCODE -eq 0) {
      cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$woPrepare`" --merge-only >> `"$log`" 2>&1"
    }
    $ErrorActionPreference = $prevErrWo
  }
  if ((Test-Path $mlPy) -and (Test-Path $mlScript)) {
    Write-Host "AI勝率・期待値・波乱度推論を実行します..."
    [System.IO.File]::AppendAllText($log, "---- AI Inference ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
    $prevErr = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $aiFrom = $raceFrom.ToString("yyyy-MM-dd")
    $aiTo = $raceTo.ToString("yyyy-MM-dd")
    cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$mlScript`" --from $aiFrom --to $aiTo >> `"$log`" 2>&1"
    $aiCode = $LASTEXITCODE
    $ErrorActionPreference = $prevErr
    if ($aiCode -ne 0) {
      Write-Host "AI推論がコード $aiCode で終了しました（詳細はログ参照）。"
      [System.IO.File]::AppendAllText($log, "AI Inference failed with exit code $aiCode`r`n", [System.Text.UTF8Encoding]::new($false))
    }
  }
  # AI推論完了後に、発走10分前までの最新スナップショット保存および10分前以降の完全確定ロックを実行する
  $freezeScript = Join-Path $root "scripts\freeze-marks.ts"
  if (Test-Path $freezeScript) {
    $dateArgs = @()
    $cursorDate = $raceFrom
    while ($cursorDate -le $raceTo) {
      $dateArgs += "--date"
      $dateArgs += $cursorDate.ToString("yyyy-MM-dd")
      $cursorDate = $cursorDate.AddDays(1)
    }
    if ($dateArgs.Count -gt 0) {
      Write-Host "発走10分前ロック判定とAI印スナップショット更新を実行します..."
      [System.IO.File]::AppendAllText($log, "---- Freeze Marks ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
      $prevErrFr = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      $argLine = ($dateArgs -join " ")
      cmd /c "chcp 65001 >nul & npx.cmd --yes tsx `"$freezeScript`" $argLine >> `"$log`" 2>&1"
      $ErrorActionPreference = $prevErrFr
    }
  }
}

if ($code -eq 0 -and -not $SkipAiInference -and $Mode -like "*-results") {
  $mlPy = Join-Path $root "ml\.venv\Scripts\python.exe"
  $monScript = Join-Path $root "ml\monitor_production.py"
  $retScript = Join-Path $root "ml\retrain_pipeline.py"
  if (Test-Path $mlPy) {
    $prevErr = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    if (Test-Path $monScript) {
      Write-Host "確定成績とAI予測の事後モニタリングを実行します..."
      [System.IO.File]::AppendAllText($log, "---- AI Monitor ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
      cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$monScript`" >> `"$log`" 2>&1"
    }
    if ($Mode -eq "sunday-results" -and (Test-Path $retScript)) {
      Write-Host "週末の確定成績を学習データセットへ差分反映します..."
      [System.IO.File]::AppendAllText($log, "---- AI History Refresh ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
      cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$retScript`" --refresh-history >> `"$log`" 2>&1"
    }
    $ErrorActionPreference = $prevErr
  }
}

if ($code -eq 0 -and $Mode -eq "sunday-results") {
  $pedigreeScript = Join-Path $root "scripts\export_pedigree_data.py"
  $stakesScript = Join-Path $root "scripts\export_stakes_data.py"
  $prevErrStatic = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  if (Test-Path $pedigreeScript) {
    Write-Host "血統別データの静的JSONを再生成します..."
    [System.IO.File]::AppendAllText($log, "---- Pedigree JSON Export ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
    cmd /c "chcp 65001 >nul & python -u `"$pedigreeScript`" >> `"$log`" 2>&1"
  }
  if (Test-Path $stakesScript) {
    Write-Host "重賞検索の静的JSONを再生成します..."
    [System.IO.File]::AppendAllText($log, "---- Stakes JSON Export ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
    cmd /c "chcp 65001 >nul & python -u `"$stakesScript`" >> `"$log`" 2>&1"
  }
  $ErrorActionPreference = $prevErrStatic
}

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

function Invoke-CardWarmup {
  if ($code -ne 0) { return }
  $warmupKey = Read-DotEnvValue "BLOG_ADMIN_PASSWORD"
  if (-not $warmupKey) {
    $skip = "出走表ウォームアップをスキップしました。BLOG_ADMIN_PASSWORD がありません。"
    Write-Host $skip
    [System.IO.File]::AppendAllText($log, "$skip`r`n", [System.Text.UTF8Encoding]::new($false))
    return
  }
  $site = "https://suitei-keiba-app-seven.vercel.app"
  $rev = Get-Date -Format "yyyyMMddHHmmss"
  $headers = @{ "x-warmup-key" = $warmupKey }
  $cursor = $raceFrom
  $warmed = $false
  while ($cursor -le $raceTo) {
    $date = $cursor.ToString("yyyy-MM-dd")
    try {
      $listUri = "$site/api/card?part=warmup&phase=list&date=$date"
      $list = Invoke-RestMethod -Method POST -Uri $listUri -Headers $headers -Body "{}" -ContentType "application/json" -TimeoutSec 40
      $venues = @($list.venues) | Where-Object { $_ }
      if ($venues.Count -eq 0) {
        $none = "出走表ウォームアップ: $date にレースがありません。"
        Write-Host $none
        [System.IO.File]::AppendAllText($log, "$none`r`n", [System.Text.UTF8Encoding]::new($false))
      }
      foreach ($venue in $venues) {
        $encoded = [Uri]::EscapeDataString([string]$venue)
        $venueUri = "$site/api/card?part=warmup&phase=venue&date=$date&venue=$encoded&rev=$rev"
        Write-Host "出走表を事前計算します $date $venue"
        [System.IO.File]::AppendAllText($log, "---- Card Warmup $date $venue ----`r`n", [System.Text.UTF8Encoding]::new($false))
        $result = Invoke-RestMethod -Method POST -Uri $venueUri -Headers $headers -Body "{}" -ContentType "application/json" -TimeoutSec 280
        $done = "出走表ウォームアップ完了 $date $venue レース $($result.races)"
        Write-Host $done
        [System.IO.File]::AppendAllText($log, "$done`r`n", [System.Text.UTF8Encoding]::new($false))
        $warmed = $true
      }
    } catch {
      $fail = "出走表ウォームアップに失敗しました ${date}: $($_.Exception.Message)"
      Write-Host $fail
      [System.IO.File]::AppendAllText($log, "$fail`r`n", [System.Text.UTF8Encoding]::new($false))
    }
    $cursor = $cursor.AddDays(1)
  }
  if ($warmed) {
    try {
      $spotUri = "$site/api/card?part=warmup&phase=spotlight&rev=$rev"
      Write-Host "注目馬10選を事前計算します"
      [System.IO.File]::AppendAllText($log, "---- Spotlight Warmup ----`r`n", [System.Text.UTF8Encoding]::new($false))
      $spot = Invoke-RestMethod -Method POST -Uri $spotUri -Headers $headers -Body "{}" -ContentType "application/json" -TimeoutSec 280
      $spotDone = "注目馬10選ウォームアップ完了 日数 $($spot.days)"
      Write-Host $spotDone
      [System.IO.File]::AppendAllText($log, "$spotDone`r`n", [System.Text.UTF8Encoding]::new($false))
    } catch {
      $spotFail = "注目馬10選ウォームアップに失敗しました: $($_.Exception.Message)"
      Write-Host $spotFail
      [System.IO.File]::AppendAllText($log, "$spotFail`r`n", [System.Text.UTF8Encoding]::new($false))
    }
  }

  # Vercel Edge CDN（part=race&fast=1 / part=stat）を2並列で軽量巡回し、初回アクセスから50ms以下で返す
  $edgeScript = Join-Path $root "scripts\warmup_edge_cache.py"
  if (Test-Path $edgeScript) {
    $edgeDateArgs = @()
    $edgeCursor = $raceFrom
    while ($edgeCursor -le $raceTo) {
      $edgeDateArgs += "--date"
      $edgeDateArgs += $edgeCursor.ToString("yyyy-MM-dd")
      $edgeCursor = $edgeCursor.AddDays(1)
    }
    if ($edgeDateArgs.Count -gt 0) {
      $prevErrEdge = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        $argLine = ($edgeDateArgs -join " ")
        Write-Host "Edge CDN（part=race / part=stat）の2並列ウォームアップを実行します..."
        [System.IO.File]::AppendAllText($log, "---- Edge CDN Warmup ($Mode) ----`r`n", [System.Text.UTF8Encoding]::new($false))
        cmd /c "chcp 65001 >nul & python -u `"$edgeScript`" --skip-post --concurrency 2 $argLine >> `"$log`" 2>&1"
      } catch {
        $edgeFail = "Edge CDN ウォームアップに失敗しました（メイン取り込みは正常完了）: $($_.Exception.Message)"
        Write-Host $edgeFail
        [System.IO.File]::AppendAllText($log, "$edgeFail`r`n", [System.Text.UTF8Encoding]::new($false))
      } finally {
        $ErrorActionPreference = $prevErrEdge
      }
    }
  }
}

Invoke-CardWarmup

if (($Mode -eq "weights" -or $Mode -eq "preview-odds") -and (Test-Path $lockFile)) {
  Remove-Item -Path $lockFile -Force -ErrorAction SilentlyContinue
}

Write-Host "ログ: $log"
exit $code
