# Windows タスクスケジューラへ登録する。
# 出馬表は木曜 17:00（出走確定後・土日両日）・金曜 12:05・土曜 12:05。確定成績は土日の 18:00。
# 馬体重などの当日更新は土日 8:00 から 10 分おきで、12:05 の枠順確定とは別タスク。
# 前日オッズは金曜 18:30（土曜分）と土曜 19:30（日曜分）に発売が始まる。昼の出馬表ではまだ無いので、発売後に別タスクで取る。
# ログオンしていなくても実行する（S4U・パスワードは保存しない）。バッテリでも開始し、バッテリへ切り替わっても停止しない。
# スリープで開始時刻を逃した回は、復帰後に実行する（StartWhenAvailable）。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\register_jravan_tasks.ps1

$ErrorActionPreference = "Stop"
$ps1 = Join-Path $PSScriptRoot "auto_update_jravan.ps1"
$tasks = @(
  @{ Name = "SuiteiJvlinkThu"; Day = "THU"; Mode = "sunday-card"; Time = "17:00" },
  @{ Name = "SuiteiJvlinkFri"; Day = "FRI"; Mode = "sunday-card"; Time = "12:05" },
  @{ Name = "SuiteiJvlinkSatCard"; Day = "SAT"; Mode = "sunday-card"; Time = "12:05" },
  @{ Name = "SuiteiJvlinkSat"; Day = "SAT"; Mode = "saturday-results"; Time = "18:00" },
  @{ Name = "SuiteiJvlinkSun"; Day = "SUN"; Mode = "sunday-results"; Time = "18:00" }
)

$registered = New-Object System.Collections.Generic.List[string]

function Set-SuiteiTaskPowerConditions([string]$Name) {
  $existing = Get-ScheduledTask -TaskName $Name
  $existing.Settings.DisallowStartIfOnBatteries = $false
  $existing.Settings.StopIfGoingOnBatteries = $false
  $existing.Settings.StartWhenAvailable = $true
  $existing.Settings.WakeToRun = $true
  $existing.Settings.RestartCount = 3
  $existing.Settings.RestartInterval = "PT5M"
  Set-ScheduledTask -InputObject $existing | Out-Null
}

function Set-SuiteiTaskLogon([string]$Name) {
  $principal = Get-ScheduledTask -TaskName $Name
  $principal.Principal.LogonType = "S4U"
  $principal.Principal.RunLevel = "Limited"
  try {
    Set-ScheduledTask -InputObject $principal | Out-Null
  } catch {
    throw "タスク $Name を S4U（ログオフ中も実行）へ変更できませんでした。管理者権限が必要です。バッテリ条件と StartWhenAvailable は反映済みです。"
  }
}

foreach ($task in $tasks) {
  $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode $($task.Mode)"
  schtasks /Create /F /TN $task.Name /SC WEEKLY /D $task.Day /ST $task.Time /TR $command /RL LIMITED
  if ($LASTEXITCODE -ne 0) { throw "タスク $($task.Name) を登録できませんでした。" }
  Set-SuiteiTaskPowerConditions $task.Name
  $registered.Add($task.Name)
  Write-Host "$($task.Name) を $($task.Day) $($task.Time) に登録しました。"
}

$weights = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode weights"
schtasks /Create /F /TN SuiteiJvlinkWeights /SC WEEKLY /D SAT,SUN /ST 08:00 /RI 10 /DU 09:00 /TR $weights /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkWeights を登録できませんでした。" }
Set-SuiteiTaskPowerConditions "SuiteiJvlinkWeights"
$registered.Add("SuiteiJvlinkWeights")
Write-Host "SuiteiJvlinkWeights を土日 8:00 から 9 時間、10 分間隔で登録しました。"

$preview = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode preview-odds"
schtasks /Create /F /TN SuiteiJvlinkFriOdds /SC WEEKLY /D FRI /ST 18:40 /RI 30 /DU 04:00 /TR $preview /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkFriOdds を登録できませんでした。" }
Set-SuiteiTaskPowerConditions "SuiteiJvlinkFriOdds"
$registered.Add("SuiteiJvlinkFriOdds")
Write-Host "SuiteiJvlinkFriOdds を金曜 18:40 から 4 時間、30 分間隔で登録しました。"
schtasks /Create /F /TN SuiteiJvlinkSatOdds /SC WEEKLY /D SAT /ST 19:40 /RI 30 /DU 04:00 /TR $preview /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkSatOdds を登録できませんでした。" }
Set-SuiteiTaskPowerConditions "SuiteiJvlinkSatOdds"
$registered.Add("SuiteiJvlinkSatOdds")
Write-Host "SuiteiJvlinkSatOdds を土曜 19:40 から 4 時間、30 分間隔で登録しました。"

foreach ($name in $registered) {
  Set-SuiteiTaskLogon $name
}
