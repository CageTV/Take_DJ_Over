@echo off
setlocal
title Take DJ Over - build portable package (runs on this machine)
cd /d "%~dp0"

set "SRC=C:\Program Files\nodejs\node.exe"
set "OUT=C:\TataShare"
set "PKG=dist\Take DJ Over"

echo ==================================================
echo  Take DJ Over portable build - every step runs on this PC
echo ==================================================
echo.

if not exist "%SRC%" (
  echo [X] Node not found at "%SRC%"
  goto :fail
)

echo [1/9] staging %PKG%
if exist "dist" rmdir /s /q "dist"
if not exist "%PKG%\runtime" mkdir "%PKG%\runtime"
if not exist "%PKG%\tools" mkdir "%PKG%\tools"
if not exist "%PKG%\media" mkdir "%PKG%\media"

echo [2/9] copying app files
for %%f in (index.html styles.css launch.mjs serve.mjs favicon.ico "Take DJ Over.vbs" "Take DJ Over with console.cmd" "README - start here.txt") do (
  copy /y "%%~f" "%PKG%" >nul || goto :fail
)
xcopy /e /i /y /q js "%PKG%\js" >nul || goto :fail
xcopy /e /i /y /q media "%PKG%\media" >nul || goto :fail
xcopy /e /i /y /q tools "%PKG%\tools" >nul || goto :fail

echo [3/9] bundling the Node runtime + ffmpeg converter
copy /y "%SRC%" "%PKG%\runtime\node.exe" >nul || goto :fail
copy /y "runtime\ffmpeg.exe" "%PKG%\runtime\ffmpeg.exe" >nul || goto :fail

echo [4/9] syntax checks
"%SRC%" --check launch.mjs || goto :fail
"%SRC%" --check serve.mjs || goto :fail
for %%f in (js\*.js js\worklets\*.js tools\*.mjs) do (
  "%SRC%" --check "%%f" || goto :fail
)

echo [5/9] built-in audio/MIDI self-tests
"%SRC%" tools\bpm-check.mjs || goto :fail
"%SRC%" tools\midi-check.mjs || goto :fail

echo [6/9] live smoke test of the launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\build-smoke.ps1" || goto :fail

echo [7/9] zipping to %OUT%
if not exist "%OUT%" mkdir "%OUT%"
powershell -NoProfile -Command "Compress-Archive -Path '%PKG%' -DestinationPath '%OUT%\Take DJ Over-portable.zip' -Force" || goto :fail

echo [8/9] checking what landed in the zip
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\check-zip.ps1" -Zip "%OUT%\Take DJ Over-portable.zip" || goto :fail

echo [9/9] clearing the staging folder
rmdir /s /q "dist"
if exist "dist" (
  echo [X] could not remove dist
  goto :fail
)

echo.
echo ==================================================
echo  BUILD OK -^> %OUT%\Take DJ Over-portable.zip
echo ==================================================
pause
exit /b 0

:fail
echo.
echo ==================================================
echo  BUILD FAILED - read the first error above
echo  (dist\ is kept on failure so you can look inside)
echo ==================================================
pause
exit /b 1