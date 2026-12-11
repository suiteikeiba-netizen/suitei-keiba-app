# Windows タスクスケジューラへ登録する。
# 出馬表は木曜 17:00（出走確定後・土日両日）・金曜 11:00・土曜 11:00。確定成績は土日の 18:00。
# 馬体重などの当日更新は土日 8:00 から 10 分おきで、11:00 の変更とは別タスク。
# 前日オッズは金曜 18:30（土曜分）と土曜 19:30（日曜分）に発売が始まる。昼の出馬表ではまだ無いので、発売後に別タスクで取る。
# PC にログオンしているときだけ実行する。管理者でなくても登録できる。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\register_jravan_tasks.ps1

$ErrorActionPreference = "Stop"
$ps1 = Join-Path $PSScriptRoot "auto_update_jravan.ps1"
$tasks = @(
  @{ Name = "SuiteiJvlinkThu"; Day = "THU"; Mode = "sunday-card"; Time = "17:00" },
  @{ Name = "SuiteiJvlinkFri"; Day = "FRI"; Mode = "sunday-card"; Time = "11:00" },
  @{ Name = "SuiteiJvlinkSatCard"; Day = "SAT"; Mode = "sunday-card"; Time = "11:00" },
  @{ Name = "SuiteiJvlinkSat"; Day = "SAT"; Mode = "saturday-results"; Time = "18:00" },
  @{ Name = "SuiteiJvlinkSun"; Day = "SUN"; Mode = "sunday-results"; Time = "18:00" }
)

foreach ($task in $tasks) {
  $command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode $($task.Mode)"
  schtasks /Create /F /TN $task.Name /SC WEEKLY /D $task.Day /ST $task.Time /TR $command /RL LIMITED
  if ($LASTEXITCODE -ne 0) { throw "タスク $($task.Name) を登録できませんでした。" }
  Write-Host "$($task.Name) を $($task.Day) $($task.Time) に登録しました。"
}

$weights = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode weights"
schtasks /Create /F /TN SuiteiJvlinkWeights /SC WEEKLY /D SAT,SUN /ST 08:00 /RI 10 /DU 09:00 /TR $weights /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkWeights を登録できませんでした。" }
Write-Host "SuiteiJvlinkWeights を土日 8:00 から 9 時間、10 分間隔で登録しました。"

$preview = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$ps1`" -Mode preview-odds"
schtasks /Create /F /TN SuiteiJvlinkFriOdds /SC WEEKLY /D FRI /ST 18:40 /RI 30 /DU 04:00 /TR $preview /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkFriOdds を登録できませんでした。" }
Write-Host "SuiteiJvlinkFriOdds を金曜 18:40 から 4 時間、30 分間隔で登録しました。"
schtasks /Create /F /TN SuiteiJvlinkSatOdds /SC WEEKLY /D SAT /ST 19:40 /RI 30 /DU 04:00 /TR $preview /RL LIMITED
if ($LASTEXITCODE -ne 0) { throw "タスク SuiteiJvlinkSatOdds を登録できませんでした。" }
Write-Host "SuiteiJvlinkSatOdds を土曜 19:40 から 4 時間、30 分間隔で登録しました。"
