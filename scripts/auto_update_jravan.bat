@echo off
rem 翠蹄の自動取り込み。引数: saturday-card / sunday-card / saturday-results / sunday-results / weights
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0auto_update_jravan.ps1" -Mode %~1
exit /b %ERRORLEVEL%
