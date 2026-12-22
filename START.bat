@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $_.OwningProcess | Where-Object ProcessName -eq node | Stop-Process -Force }"
if not exist .env copy .env.example .env
call npm.cmd install
if errorlevel 1 (pause & exit /b 1)
start "" cmd /c "timeout /t 3 >nul & start http://localhost:3000/?v=2.4"
call npm.cmd start
pause
