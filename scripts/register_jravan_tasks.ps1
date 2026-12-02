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
