# 2027 年始（1/3〜1/5）の月曜金杯など、通常の「土日」週次タスクだけでは拾えない開催向けの一回限りタスクを登録する。
# 旧 EncodedCommand 版は cmd 内の `"$log"` 引用符が壊れ、取り込み本体が実行されずログ行だけ残る不具合があった。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\register_2027open_tasks.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$ps1 = Join-Path $PSScriptRoot "auto_update_jravan.ps1"
$logDir = Join-Path $env:LOCALAPPDATA "suitei-keiba"

function Set-SuiteiOpenTaskConditions([Microsoft.Management.Infrastructure.CimInstance]$Task) {
  $Task.Settings.DisallowStartIfOnBatteries = $false
  $Task.Settings.StopIfGoingOnBatteries = $false
  $Task.Settings.StartWhenAvailable = $true
  $Task.Settings.WakeToRun = $true
  $Task.Settings.RestartCount = 3
  $Task.Settings.RestartInterval = "PT5M"
  $Task.Settings.MultipleInstances = "IgnoreNew"
  $Task.Settings.ExecutionTimeLimit = "PT72H"
  Set-ScheduledTask -InputObject $Task | Out-Null
}

function Set-SuiteiOpenTaskLogon([string]$Name) {
  $task = Get-ScheduledTask -TaskName $Name
  $task.Principal.LogonType = "S4U"
  $task.Principal.RunLevel = "Limited"
  try {
    Set-ScheduledTask -InputObject $task | Out-Null
  } catch {
    Write-Warning "タスク $Name を S4U にできませんでした（管理者権限が必要な場合があります）。Interactive のままです。"
  }
}

function Register-OpenJvTask {
  param(
    [string]$Name,
    [string]$DateYmd,
    [string]$TimeHms,
    [string]$Arguments,
    [string]$Schedule = "ONCE"
  )
  $sd = "{0}/{1}/{2}" -f $DateYmd.Substring(0, 4), $DateYmd.Substring(4, 2), $DateYmd.Substring(6, 2)
  $st = $TimeHms
  $tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" $Arguments"
  schtasks /Create /F /TN $Name /SC $Schedule /SD $sd /ST $st /TR $tr /RL LIMITED | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "タスク $Name を登録できませんでした。" }
  Set-SuiteiOpenTaskConditions (Get-ScheduledTask -TaskName $Name)
  Set-SuiteiOpenTaskLogon $Name
  Write-Host "$Name を $sd $st に登録しました。"
}

# 1/3（日）開催の出馬表は土曜12:05時点ではJV未配信のことが多いため、当日朝と前日夜に再取得する。
Register-OpenJvTask -Name "Suitei2027Open_0102_OpenCard" -DateYmd "20270102" -TimeHms "12:20" -Arguments "-Mode fixed-card -FromYmd 20270104 -ToYmd 20270105 -OpenFromYmd 20261229"
Register-OpenJvTask -Name "Suitei2027Open_0102_SunCardRetry" -DateYmd "20270102" -TimeHms "18:30" -Arguments "-Mode fixed-card -FromYmd 20270103 -ToYmd 20270103 -OpenFromYmd 20261227"
Register-OpenJvTask -Name "Suitei2027Open_0103_SundayCard" -DateYmd "20270103" -TimeHms "07:30" -Arguments "-Mode fixed-card -FromYmd 20270103 -ToYmd 20270103 -OpenFromYmd 20261227"
Register-OpenJvTask -Name "Suitei2027Open_0103_Card" -DateYmd "20270103" -TimeHms "10:20" -Arguments "-Mode fixed-card -FromYmd 20270104 -ToYmd 20270105 -OpenFromYmd 20261230"
Register-OpenJvTask -Name "Suitei2027Open_0103_Odds" -DateYmd "20270103" -TimeHms "19:30" -Arguments "-Mode fixed-weights -FromYmd 20270104 -ToYmd 20270104 -OpenFromYmd 20270103"
Register-OpenJvTask -Name "Suitei2027Open_0104_NextCard" -DateYmd "20270104" -TimeHms "10:20" -Arguments "-Mode fixed-card -FromYmd 20270105 -ToYmd 20270105 -OpenFromYmd 20261231"
Register-OpenJvTask -Name "Suitei2027Open_0104_Odds" -DateYmd "20270104" -TimeHms "19:30" -Arguments "-Mode fixed-weights -FromYmd 20270104 -ToYmd 20270104 -OpenFromYmd 20270104"
Register-OpenJvTask -Name "Suitei2027Open_0104_Results" -DateYmd "20270104" -TimeHms "18:00" -Arguments "-Mode fixed-results -FromYmd 20270104 -ToYmd 20270104 -OpenFromYmd 20270104"
Register-OpenJvTask -Name "Suitei2027Open_0105_Results" -DateYmd "20270105" -TimeHms "18:00" -Arguments "-Mode fixed-results -FromYmd 20270105 -ToYmd 20270105 -OpenFromYmd 20270105 -CleanupAfterResults"

$weightsTr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode weights"
schtasks /Create /F /TN Suitei2027Open_0104_Weights /SC ONCE /SD 2027/01/04 /ST 08:40 /RI 5 /DU 08:30 /TR $weightsTr /RL LIMITED | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Suitei2027Open_0104_Weights を登録できませんでした。" }
Set-SuiteiOpenTaskConditions (Get-ScheduledTask -TaskName "Suitei2027Open_0104_Weights")
Set-SuiteiOpenTaskLogon "Suitei2027Open_0104_Weights"
schtasks /Create /F /TN Suitei2027Open_0105_Weights /SC ONCE /SD 2027/01/05 /ST 08:40 /RI 5 /DU 08:30 /TR $weightsTr /RL LIMITED | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Suitei2027Open_0105_Weights を登録できませんでした。" }
Set-SuiteiOpenTaskConditions (Get-ScheduledTask -TaskName "Suitei2027Open_0105_Weights")
Set-SuiteiOpenTaskLogon "Suitei2027Open_0105_Weights"

Write-Host "LineWatcher は C:\suitei-line-bet\start_watcher.bat の既存登録をそのまま使います。"
Write-Host "ログ: $logDir\jvlink.log （2027open 専用ログは廃止し auto_update と統合）"