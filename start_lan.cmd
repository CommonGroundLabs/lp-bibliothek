@echo off
rem Startet die LP-Bibliothek im Heimnetz erreichbar (fuer die Android-App):
rem http://<IP-des-Rechners>:8765  -  die Adresse wird im Fenster angezeigt.
rem Die /api-Endpunkte (Discogs, Spotify, Sync) bleiben nur lokal erreichbar.
setlocal
cd /d "%~dp0"

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY where python3 >nul 2>nul && set "PY=python3"
if not defined PY (
  echo Python wurde nicht gefunden.
  echo Bitte von https://www.python.org/downloads/ installieren ^(Haken bei "Add python.exe to PATH"^).
  pause
  exit /b 1
)

%PY% app_server.py --lan --open
if errorlevel 1 pause
