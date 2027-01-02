# 翠蹄の JRA-VAN 自動取り込み。日本時間の PC 時計で動かす。
# -Mode saturday-card    土曜分のみ取得したいときの手動用
# -Mode sunday-card      木曜 17:00は出走確定後の土日両日（枠順確定前）、金曜 11:00は枠順確定後の土曜と日曜、土曜 11:00は日曜確定分だけ
# -Mode saturday-results 土曜 18:00。土曜の確定成績と払戻
# -Mode sunday-results   日曜 18:00。日曜の確定成績と払戻、5年/10年の削除
# -Mode weights          土日 8:00 から 10 分おき。馬体重・馬場・取消・騎手変更を反映し、印を再計算する
# -Mode preview-odds     金曜 18:40 以降は土曜、土曜 19:40 以降は日曜の単勝オッズだけを反映する
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("saturday-card", "sunday-card", "saturday-results", "sunday-results", "weights", "preview-odds", "fixed-card", "fixed-weights", "fixed-results")]
  [string]$Mode,
  [string]$FromYmd = "",
  [string]$ToYmd = "",
  [string]$OpenFromYmd = "",
  [switch]$SkipAiInference,
  [switch]$WarmupOnly,
  [switch]$CleanupAfterResults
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
  "fixed-card" {
    if ($FromYmd -notmatch "^\d{8}$" -or $ToYmd -notmatch "^\d{8}$") {
      throw "fixed-card では -FromYmd と -ToYmd（YYYYMMDD）が必須です。"
    }
    $raceFrom = [DateTime]::ParseExact($FromYmd, "yyyyMMdd", $null).Date
    $raceTo = [DateTime]::ParseExact($ToYmd, "yyyyMMdd", $null).Date
  }
  "fixed-weights" {
    if ($FromYmd -notmatch "^\d{8}$") {
      throw "fixed-weights では -FromYmd（YYYYMMDD）が必須です。"
    }
    $raceFrom = [DateTime]::ParseExact($FromYmd, "yyyyMMdd", $null).Date
    $raceTo = if ($ToYmd -match "^\d{8}$") { [DateTime]::ParseExact($ToYmd, "yyyyMMdd", $null).Date } else { $raceFrom }
  }
  "fixed-results" {
    if ($FromYmd -notmatch "^\d{8}$" -or $ToYmd -notmatch "^\d{8}$") {
      throw "fixed-results では -FromYmd と -ToYmd（YYYYMMDD）が必須です。"
    }
    $raceFrom = [DateTime]::ParseExact($FromYmd, "yyyyMMdd", $null).Date
    $raceTo = [DateTime]::ParseExact($ToYmd, "yyyyMMdd", $null).Date
  }
}
# 出馬表は開催日より前に公開される。取得開始をレース当日にすると、確定前の公開分を読み落とす。
$openFrom = if ($OpenFromYmd -match "^\d{8}$") {
  $OpenFromYmd
} elseif ($Mode -eq "fixed-card") {
  $raceFrom.AddDays(-6).ToString("yyyyMMdd")
} elseif ($Mode -eq "fixed-weights") {
  $raceFrom.AddDays(-1).ToString("yyyyMMdd")
} elseif ($Mode -eq "fixed-results") {
  $raceFrom.ToString("yyyyMMdd")
} elseif ($Mode -like "*-card") {
  $raceFrom.AddDays(-6).ToString("yyyyMMdd")
} else {
  $today.ToString("yyyyMMdd")
}
$pyArgs = @(
  "-3-32",
  "scripts\import_jravan.py",
  "--jvlink",
  "--open-from", $openFrom,
  "--from", $raceFrom.ToString("yyyyMMdd"),
  "--to", $raceTo.ToString("yyyyMMdd")
)
if ($Mode -eq "weights" -or $Mode -eq "fixed-weights") {
  $pyArgs += "--weights"
  if (-not $SkipAiInference) { $pyArgs += "--skip-freeze" }
}
if ($Mode -eq "preview-odds") {
  # オッズだけを足す。出馬表の取り直しや印の固定はしない。
  $pyArgs += "--weights"
  $pyArgs += "--skip-freeze"
}
if ($Mode -like "*-card" -or $Mode -eq "fixed-card") {
  if ($SkipAiInference) { $pyArgs += "--freeze" } else { $pyArgs += "--skip-freeze" }
}
if ($Mode -like "*-results" -or $Mode -eq "fixed-results") { $pyArgs += "--freeze" }
if ($Mode -eq "sunday-results") { $pyArgs += "--cleanup" }
if ($Mode -eq "fixed-results" -and $CleanupAfterResults) { $pyArgs += "--cleanup" }

Write-Host ("{0} 対象レース日 {1} から {2} 公開日 {3}" -f $Mode, $raceFrom.ToString("yyyyMMdd"), $raceTo.ToString("yyyyMMdd"), $openFrom)

# タスクスケジューラにはウィンドウが無い。Python の出力はログへ残し、
# 権限エラーで別の JV-Link を起動しない。
$env:PYTHONUNBUFFERED = "1"
$env:PYTHONIOENCODING = "utf-8"
$logDir = Join-Path $env:LOCALAPPDATA "suitei-keiba"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "jvlink.log"
$lockFile = Join-Path $logDir "jvlink.lock"
$logEncoding = [System.Text.UTF8Encoding]::new($false)
$jvlinkLockHeld = $false
$JV_LOCK_WAIT_SECONDS = 60
$JV_LOG_RETRY_SECONDS = 60

function Get-JvlinkLockHolder {
  if (-not (Test-Path $lockFile)) { return @{ Pid = 0; Alive = $false; AgeMin = 0 } }
  try {
    $lockInfo = Get-Content -Path $lockFile -Raw -ErrorAction SilentlyContinue
    $lockPid = 0
    if ($lockInfo -match "PID=(\d+)") { $lockPid = [int]$Matches[1] }
    $lockAgeMin = ((Get-Date) - (Get-Item $lockFile).LastWriteTime).TotalMinutes
    $alive = ($lockPid -gt 0) -and ($lockPid -ne $PID) -and ($null -ne (Get-Process -Id $lockPid -ErrorAction SilentlyContinue))
    return @{ Pid = $lockPid; Alive = $alive; AgeMin = $lockAgeMin }
  } catch {
    return @{ Pid = 0; Alive = $false; AgeMin = 999 }
  }
}

function Wait-AcquireJvlinkLock {
  $deadline = (Get-Date).AddSeconds($JV_LOCK_WAIT_SECONDS)
  while ($true) {
    $holder = Get-JvlinkLockHolder
    if (-not $holder.Alive -or $holder.AgeMin -ge 15) {
      Set-Content -Path $lockFile -Value ("PID={0};MODE={1};AT={2:yyyy-MM-dd HH:mm:ss}" -f $PID, $Mode, (Get-Date)) -Encoding UTF8 -ErrorAction Stop
      $script:jvlinkLockHeld = $true
      return
    }
    if ((Get-Date) -ge $deadline) {
      throw "JV-Link 更新の排他ロック待機が${JV_LOCK_WAIT_SECONDS}秒を超えました（保有PID=$($holder.Pid)）。"
    }
    Start-Sleep -Seconds 2
  }
}

function Append-JvlinkLog([string]$Text) {
  $deadline = (Get-Date).AddSeconds($JV_LOG_RETRY_SECONDS)
  while ($true) {
    try {
      [System.IO.File]::AppendAllText($log, $Text, $logEncoding)
      return
    } catch [System.IO.IOException] {
      if ((Get-Date) -ge $deadline) { throw }
      Start-Sleep -Milliseconds 500
    }
  }
}

try {
  Wait-AcquireJvlinkLock
} catch {
  Write-Host $_.Exception.Message
  try { Append-JvlinkLog ("---- {0:yyyy-MM-dd HH:mm:ss} {1} ----`r`n{2}`r`n" -f (Get-Date), $Mode, $_.Exception.Message) } catch { }
  exit 1
}

$stamp = "---- {0:yyyy-MM-dd HH:mm:ss} {1} ----`r`n{2}`r`n" -f (Get-Date), $Mode, ("{0} 対象レース日 {1} から {2} 公開日 {3}" -f $Mode, $raceFrom.ToString("yyyyMMdd"), $raceTo.ToString("yyyyMMdd"), $openFrom)
Append-JvlinkLog $stamp

$MAX_RETRY_ATTEMPTS = 3
$RETRY_BASE_DELAY_SECONDS = 5

function Invoke-CommandWithRetry([string]$Label, [string]$CommandLine) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $lastCode = 1
  try {
    for ($attempt = 1; $attempt -le $MAX_RETRY_ATTEMPTS; $attempt += 1) {
      cmd /c "chcp 65001 >nul & $CommandLine >> `"$log`" 2>&1"
      $lastCode = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
      if ($lastCode -eq 0) { return 0 }
      if ($attempt -lt $MAX_RETRY_ATTEMPTS) {
        $waitSec = $RETRY_BASE_DELAY_SECONDS * $attempt
        $msg = "${Label} が終了コード ${lastCode} で失敗しました。${waitSec}秒後に自動リトライします（${attempt}/${MAX_RETRY_ATTEMPTS}）。"
        Write-Host $msg
        Append-JvlinkLog "$msg`r`n"
        Start-Sleep -Seconds $waitSec
      }
    }
    return $lastCode
  } finally {
    $ErrorActionPreference = $previous
  }
}

function Invoke-JvImport([string[]]$Arguments) {
  $quoted = ($Arguments | ForEach-Object {
    if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
  }) -join " "
  return Invoke-CommandWithRetry "JRA-VAN取り込み・Supabase書き込み" "py $quoted"
}

function Test-JvCardImported {
  param([int]$MinRaces = 1)
  if ($MinRaces -le 0) { return $true }
  try {
    $tail = @(Get-Content -Path $log -Tail 80 -ErrorAction SilentlyContinue) -join "`n"
    if ($tail -match "出馬表\s+(\d+)\s+頭、(\d+)\s+レース") {
      return [int]$Matches[2] -ge $MinRaces
    }
  } catch { }
  return $false
}

if ($WarmupOnly) {
  $code = 0
} else {
  $code = Invoke-JvImport $pyArgs
  if ($code -eq 0 -and ($Mode -eq "fixed-card" -or $Mode -like "*-card")) {
    $expectRaces = if ($Mode -eq "fixed-card") { 1 } elseif ($Mode -eq "sunday-card" -and $today.DayOfWeek -eq [DayOfWeek]::Saturday) { 1 } else { 0 }
    $retryCard = ($Mode -eq "fixed-card") -or ($Mode -eq "sunday-card" -and $today.DayOfWeek -eq [DayOfWeek]::Saturday)
    if ($retryCard -and $expectRaces -gt 0 -and -not (Test-JvCardImported -MinRaces $expectRaces)) {
      for ($emptyTry = 1; $emptyTry -le 2; $emptyTry += 1) {
        $waitSec = 120 * $emptyTry
        $emptyMsg = "出馬表がまだJV-Linkに無いか0レースでした。${waitSec}秒後に再取得します（${emptyTry}/2）。"
        Write-Host $emptyMsg
        Append-JvlinkLog "$emptyMsg`r`n"
        Start-Sleep -Seconds $waitSec
        $code = Invoke-JvImport $pyArgs
        if ($code -ne 0) { break }
        if (Test-JvCardImported -MinRaces $expectRaces) { break }
      }
      if ($code -eq 0 -and -not (Test-JvCardImported -MinRaces $expectRaces)) {
        $failMsg = "${Mode}: 最大リトライ後も出馬表レースが0のままです。"
        Write-Host $failMsg
        Append-JvlinkLog "$failMsg`r`n"
        $code = 2
      }
    }
  }
}
if (-not $WarmupOnly -and $code -ne 0) {
  $tail = @(Get-Content -Path $log -Tail 40 -ErrorAction SilentlyContinue) -join "`n"
  # 32bit が起動できないときだけ再実行する。権限エラーで二本目を起動すると JV-Link が止まる。
  if ($tail -match "No suitable Python runtime|pywin32|指定された Python") {
    Write-Host "32bit Python で失敗したため、通常の py で再実行します。"
    Append-JvlinkLog "32bit Python で失敗したため、通常の py で再実行します。`r`n"
    $code = Invoke-JvImport @($pyArgs | Where-Object { $_ -ne "-3-32" })
  }
}

function Invoke-CardWarmup {
  if ($code -ne 0) { return }
  $edgeScript = Join-Path $root "scripts\warmup_edge_cache.py"
  if (-not (Test-Path $edgeScript)) {
    $skip = "出走表の事前完成をスキップしました。事前完成用の台本がありません。"
    Write-Host $skip
    Append-JvlinkLog( "$skip`r`n")
    return
  }
  $edgeDateArgs = @()
  $edgeCursor = $raceFrom
  while ($edgeCursor -le $raceTo) {
    $edgeDateArgs += "--date"
    $edgeDateArgs += $edgeCursor.ToString("yyyy-MM-dd")
    $edgeCursor = $edgeCursor.AddDays(1)
  }
  if ($edgeDateArgs.Count -eq 0) { return }
  $prevErrEdge = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $argLine = ($edgeDateArgs -join " ")
    Write-Host "開催日全レースの完成パックを裏側で並列生成し、高速記憶へ流し込みます..."
    Append-JvlinkLog( "---- Card Warmup parallel ($Mode) ----`r`n")
    $warmupCode = Invoke-CommandWithRetry "ウォームアップ通信（warmup_edge_cache.py）" "python -u `"$edgeScript`" --concurrency 12 $argLine"
    if ($warmupCode -ne 0) {
      $edgeFail = "出走表の事前完成が最大${MAX_RETRY_ATTEMPTS}回リトライ後も失敗しました（終了コード: $warmupCode ／ メイン取り込みは正常完了）"
      Write-Host $edgeFail
      Append-JvlinkLog( "$edgeFail`r`n")
    }
  } catch {
    $edgeFail = "出走表の事前完成に失敗しました（メイン取り込みは正常完了）: $($_.Exception.Message)"
    Write-Host $edgeFail
    Append-JvlinkLog( "$edgeFail`r`n")
  } finally {
    $ErrorActionPreference = $prevErrEdge
  }
}

$cardWarmupCompleted = $false
if (-not $WarmupOnly -and $code -eq 0 -and -not $SkipAiInference -and ($Mode -like "*-card" -or $Mode -eq "fixed-card" -or $Mode -eq "weights" -or $Mode -eq "fixed-weights")) {
  $mlPy = Join-Path $root "ml\.venv\Scripts\python.exe"
  $mlScript = Join-Path $root "ml\predict_upcoming.py"
  $woExtract = Join-Path $root "ml\extract_jravan_history.py"
  $woPrepare = Join-Path $root "ml\prepare_training_data.py"
  if (($Mode -like "*-card" -or $Mode -eq "fixed-card") -and (Test-Path $woExtract) -and (Test-Path $woPrepare) -and (Test-Path $mlPy)) {
    Write-Host "最新のJRA-VAN調教データ（坂路・ウッド）を取り込みます..."
    Append-JvlinkLog( "---- Workout Refresh ($Mode) ----`r`n")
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
    Append-JvlinkLog( "---- AI Inference ($Mode) ----`r`n")
    $prevErr = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $aiFrom = $raceFrom.ToString("yyyy-MM-dd")
    $aiTo = $raceTo.ToString("yyyy-MM-dd")
    cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$mlScript`" --from $aiFrom --to $aiTo >> `"$log`" 2>&1"
    $aiCode = $LASTEXITCODE
    $ErrorActionPreference = $prevErr
    if ($aiCode -ne 0) {
      Write-Host "AI推論がコード $aiCode で終了しました（詳細はログ参照）。"
      Append-JvlinkLog( "AI Inference failed with exit code $aiCode`r`n")
    }
  }
  # 10分前ロック確定（freeze-marks.ts）の前に、必ず最新 statBoard / card ウォームアップを完了させる
  Invoke-CardWarmup
  $cardWarmupCompleted = $true
  # ウォームアップ完了後に、発走10分前までの最新スナップショット保存および10分前以降の完全確定ロックを実行する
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
      Append-JvlinkLog( "---- Freeze Marks ($Mode) ----`r`n")
      $argLine = ($dateArgs -join " ")
      $freezeCode = Invoke-CommandWithRetry "Supabase印ロック書き込み（freeze-marks.ts）" "npx.cmd --yes tsx `"$freezeScript`" $argLine"
      if ($freezeCode -ne 0) {
        $freezeFail = "発走10分前ロック書き込みが最大${MAX_RETRY_ATTEMPTS}回リトライ後も失敗しました（終了コード: $freezeCode）。"
        Write-Host $freezeFail
        Append-JvlinkLog( "$freezeFail`r`n")
      }
    }
  }
}

if (-not $WarmupOnly -and $code -eq 0 -and -not $SkipAiInference -and ($Mode -like "*-results" -or $Mode -eq "fixed-results")) {
  $mlPy = Join-Path $root "ml\.venv\Scripts\python.exe"
  $monScript = Join-Path $root "ml\monitor_production.py"
  $retScript = Join-Path $root "ml\retrain_pipeline.py"
  if (Test-Path $mlPy) {
    $prevErr = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    if (Test-Path $monScript) {
      Write-Host "確定成績とAI予測の事後モニタリングを実行します..."
      Append-JvlinkLog( "---- AI Monitor ($Mode) ----`r`n")
      cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$monScript`" >> `"$log`" 2>&1"
    }
    if ($Mode -eq "sunday-results" -and (Test-Path $retScript)) {
      Write-Host "週末の確定成績を学習データセットへ差分反映します..."
      Append-JvlinkLog( "---- AI History Refresh ($Mode) ----`r`n")
      cmd /c "chcp 65001 >nul & `"$mlPy`" -u `"$retScript`" --refresh-history >> `"$log`" 2>&1"
    }
    $ErrorActionPreference = $prevErr
  }
}

if (-not $WarmupOnly -and $code -eq 0 -and $Mode -eq "sunday-results") {
  $pedigreeScript = Join-Path $root "scripts\export_pedigree_data.py"
  $stakesScript = Join-Path $root "scripts\export_stakes_data.py"
  $prevErrStatic = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  if (Test-Path $pedigreeScript) {
    Write-Host "血統別データの静的JSONを再生成します..."
    Append-JvlinkLog( "---- Pedigree JSON Export ($Mode) ----`r`n")
    cmd /c "chcp 65001 >nul & python -u `"$pedigreeScript`" >> `"$log`" 2>&1"
  }
  if (Test-Path $stakesScript) {
    Write-Host "重賞検索の静的JSONを再生成します..."
    Append-JvlinkLog( "---- Stakes JSON Export ($Mode) ----`r`n")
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

function Invoke-WarmupPost([string]$Uri, [int]$TimeoutSec, [string]$Key) {
  $lastError = $null
  for ($attempt = 1; $attempt -le $MAX_RETRY_ATTEMPTS; $attempt += 1) {
    try {
      $req = [System.Net.HttpWebRequest]::Create($Uri)
      $req.Method = "POST"
      $req.ContentType = "application/json; charset=utf-8"
      $req.Accept = "application/json"
      $req.Timeout = $TimeoutSec * 1000
      $req.ReadWriteTimeout = $TimeoutSec * 1000
      $req.Headers.Add("x-warmup-key", $Key)
      $payload = [System.Text.Encoding]::UTF8.GetBytes("{}")
      $req.ContentLength = $payload.Length
      $stream = $req.GetRequestStream()
      try { $stream.Write($payload, 0, $payload.Length) } finally { $stream.Close() }
      $res = $req.GetResponse()
      try {
        $reader = New-Object System.IO.StreamReader($res.GetResponseStream(), [System.Text.UTF8Encoding]::new($false))
        try { $text = $reader.ReadToEnd() } finally { $reader.Close() }
      } finally {
        $res.Close()
      }
      if ([string]::IsNullOrWhiteSpace($text)) { return $null }
      return ($text | ConvertFrom-Json)
    } catch {
      $lastError = $_
      if ($attempt -lt $MAX_RETRY_ATTEMPTS) {
        $waitSec = $RETRY_BASE_DELAY_SECONDS * $attempt
        $msg = "ウォームアップPOST通信が失敗しました（$($_.Exception.Message)）。${waitSec}秒後に自動リトライします（${attempt}/${MAX_RETRY_ATTEMPTS}）。"
        Write-Host $msg
        Append-JvlinkLog "$msg`r`n"
        Start-Sleep -Seconds $waitSec
      }
    }
  }
  throw $lastError
}

if (-not $cardWarmupCompleted) {
  Invoke-CardWarmup
}

if ($jvlinkLockHeld -and (Test-Path $lockFile)) {
  try {
    $lockInfo = Get-Content -Path $lockFile -Raw -ErrorAction SilentlyContinue
    if ($lockInfo -match "PID=$PID;") {
      Remove-Item -Path $lockFile -Force -ErrorAction SilentlyContinue
    }
  } catch {
    Remove-Item -Path $lockFile -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "ログ: $log"
exit $code
