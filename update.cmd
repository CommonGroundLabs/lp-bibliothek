@echo off
chcp 65001 >nul
rem LP-Bibliothek aktualisieren (Code), Sammlung und Cover bleiben unangetastet
setlocal
cd /d "%~dp0"

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY where python3 >nul 2>nul && set "PY=python3"
if not defined PY (
  echo Python wurde nicht gefunden.
  pause
  exit /b 1
)

%PY% update.py %*
echo.
pause
