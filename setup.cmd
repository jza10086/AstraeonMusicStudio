@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  uv venv --python 3.12 .venv || exit /b 1
)
uv pip install --python .venv\Scripts\python.exe -r requirements.txt || exit /b 1
call npm.cmd ci --no-fund --no-audit || exit /b 1
call npm.cmd run build || exit /b 1
