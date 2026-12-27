@echo off
rem Baut die Android-App (Debug-APK) aus dem Ordner web/ und legt sie als
rem LP-Bibliothek.apk neben dieses Skript.
rem
rem Voraussetzung: Android Studio (liefert JDK und Android-SDK), Node.js.
rem Sammlung vorher am Rechner aktualisieren:
rem   python sync.py            Sammlung + Cover
rem   python sync_previews.py   30-Sekunden-Vorschauen (optional)
rem   python sync_trivia.py     Wikipedia-Trivia (optional)
rem   python sync_gaps.py       Lücken-Analyse (optional, braucht Discogs-Token)
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "JAVA_HOME="
for %%P in ("%ProgramFiles%\Android\Android Studio\jbr" "%ProgramFiles%\Android\Android Studio1\jbr" "%ProgramFiles%\Android\Android Studio2\jbr" "%LOCALAPPDATA%\Programs\Android Studio\jbr" "%ProgramFiles%\Android\Android Studio\jre") do (
  if exist "%%~P\bin\java.exe" set "JAVA_HOME=%%~P"
)
if not defined JAVA_HOME (
  echo Kein JDK aus Android Studio gefunden. Bitte Android Studio installieren oder JAVA_HOME auf ein JDK 21+ setzen.
  exit /b 1
)
echo JDK: !JAVA_HOME!

if not defined ANDROID_HOME (
  if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
)
if not defined ANDROID_HOME (
  echo Android-SDK nicht gefunden. Bitte in Android Studio einmal den SDK Manager oeffnen oder ANDROID_HOME setzen.
  exit /b 1
)
if not exist "android\local.properties" (
  set "SDKPATH=!ANDROID_HOME:\=/!"
  > android\local.properties echo sdk.dir=!SDKPATH!
  echo SDK: !ANDROID_HOME!
)

if not exist "web\collection.json" (
  echo Hinweis: web\collection.json fehlt - die App startet dann ohne Sammlung.
  echo          Vorher "python sync.py" ausfuehren.
)

echo.
echo [1/3] Web-Dateien in das Android-Projekt kopieren ...
call npx cap sync android || exit /b 1

echo [2/3] APK bauen (Gradle) ...
cd android
call .\gradlew.bat assembleDebug || exit /b 1
cd ..

echo [3/3] APK ablegen ...
copy /Y "android\app\build\outputs\apk\debug\app-debug.apk" "LP-Bibliothek.apk" >nul || exit /b 1
for %%F in ("LP-Bibliothek.apk") do echo Fertig: %%~fF (%%~zF Bytes)
echo Installieren per USB-Kabel:  adb install -r LP-Bibliothek.apk
echo Oder die Datei aufs Handy kopieren und dort oeffnen (Installation aus unbekannten Quellen erlauben).
endlocal
