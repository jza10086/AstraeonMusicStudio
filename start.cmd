@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" call setup.cmd
if errorlevel 1 exit /b 1
if not exist "dist\index.html" call npm.cmd run build
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -B launch.py %*
if errorlevel 1 pause
