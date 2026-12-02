# Windows タスクスケジューラへ、日本時間 18:00 の4本を登録する。
# PC にログオンしているときだけ実行する。管理者でなくても登録できる。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\register_jravan_tasks.ps1

$ErrorActionPreference = "Stop"
$ps1 = Join-Path $PSScriptRoot "auto_update_jravan.ps1"
$tasks = @(
  @{ Name = "SuiteiJvlinkThu"; Day = "THU"; Mode = "saturday-card" },
  @{ Name = "SuiteiJvlinkFri"; Day = "FRI"; Mode = "sunday-card" },
  @{ Name = "SuiteiJvlinkSat"; Day = "SAT"; Mode = "saturday-results" },
  @{ Name = "SuiteiJvlinkSun"; Day = "SUN"; Mode = "sunday-results" }
)

foreach ($task in $tasks) {
  $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode $($task.Mode)"
  schtasks /Create /F /TN $task.Name /SC WEEKLY /D $task.Day /ST 18:00 /TR $command /RL LIMITED
  if ($LASTEXITCODE -ne 0) { throw "タスク $($task.Name) を登録できませんでした。" }
  Write-Host "$($task.Name) を $($task.Day) 18:00 に登録しました。"
}

$weights = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode weights"
schtasks /Create /F /TN SuiteiJvlinkWeights /SC WEEKLY /D SAT,SUN /ST 08:00 /RI 10 /DU 09:00 /TR $weights /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkWeights を登録できませんでした。" }
Write-Host "SuiteiJvlinkWeights を土日 8:00 から 9 時間、10 分間隔で登録しました。"
