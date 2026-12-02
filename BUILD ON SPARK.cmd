@echo off
setlocal
title Take DJ Over - build portable package (SPARK only)
pushd "%~dp0"

rem ---------------------------------------------------------------------------
rem  SPARK ONLY. This script stages a working copy beside itself and writes the
rem  zip into %OUT%, so a build must never land on the desktop PC. It refuses to
rem  run unless it is on SPARK or was started from the SPARK share, and refuses
rem  again if that share cannot be reached.
rem ---------------------------------------------------------------------------
set "OUT=\\SPARK\c$\TataShare"
set "PKG=dist\Take DJ Over"
set "SRC=C:\Program Files\nodejs\node.exe"

set "HERE=%~dp0"
set "HEAD=%HERE:~0,8%"
if /i "%HEAD%"=="\\SPARK\" goto :allowed
if /i "%COMPUTERNAME%"=="SPARK" goto :allowed
echo.
echo  [X] REFUSING TO BUILD - this machine is not SPARK
echo      A build writes %OUT% and stages a working copy beside this script.
echo      Run it on SPARK, or from \\SPARK\c$\Projects\T-DJ.
echo      Machine: "%COMPUTERNAME%"    Script: %HERE%
echo.
goto :fail
:allowed

if not exist "%OUT%" (
  echo [X] SPARK is not reachable at %OUT%
  goto :fail
)
if not exist "%SRC%" if exist "runtime\node.exe" set "SRC=%CD%\runtime\node.exe"
if not exist "%SRC%" (
  echo [X] no Node runtime: "%SRC%" and runtime\node.exe are both missing
  goto :fail
)
if not exist "runtime\ffmpeg.exe" (
  echo [X] runtime\ffmpeg.exe is missing - the converter cannot be bundled
  goto :fail
)

echo ==================================================
echo  Take DJ Over portable build - SPARK only
echo  zip lands in %OUT%
echo ==================================================
echo.

echo [1/9] staging %PKG%
if exist "dist" rmdir /s /q "dist"
if not exist "%PKG%\runtime" mkdir "%PKG%\runtime"
if not exist "%PKG%\tools" mkdir "%PKG%\tools"
if not exist "%PKG%\media" mkdir "%PKG%\media"

echo [2/9] copying app files
for %%f in (index.html styles.css launch.mjs serve.mjs favicon.ico "Take DJ Over.vbs" "Take DJ Over with console.cmd" "README - start here.txt") do (
  copy /y "%%~f" "%PKG%" || goto :fail
)
xcopy /e /i /y /q js "%PKG%\js" || goto :fail
xcopy /e /i /y /q media "%PKG%\media" || goto :fail
xcopy /e /i /y /q tools "%PKG%\tools" || goto :fail
xcopy /e /i /y /q vendor "%PKG%\vendor" || goto :fail
xcopy /e /i /y /q models "%PKG%\models" || goto :fail

echo [3/9] bundling the Node runtime + ffmpeg converter
copy /y "%SRC%" "%PKG%\runtime\node.exe" || goto :fail
copy /y "runtime\ffmpeg.exe" "%PKG%\runtime\ffmpeg.exe" || goto :fail

echo [4/9] syntax checks
"%SRC%" --check launch.mjs || goto :fail
"%SRC%" --check serve.mjs || goto :fail
"%SRC%" tools\stems.mjs --selftest || goto :fail
for %%f in (js\*.js js\worklets\*.js tools\*.mjs) do (
  "%SRC%" --check "%%f" || goto :fail
)

echo [5/9] built-in audio/MIDI self-tests
"%SRC%" tools\bpm-check.mjs || goto :fail
"%SRC%" tools\midi-check.mjs || goto :fail
"%SRC%" tools\go-led-check.mjs || goto :fail

echo [6/9] live smoke test of the launcher
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\build-smoke.ps1" || goto :fail

echo [7/9] zipping to %OUT%
if not exist "%OUT%" mkdir "%OUT%"
powershell -NoProfile -Command "Compress-Archive -Path '%CD%\%PKG%' -DestinationPath '%OUT%\Take DJ Over-portable.zip' -Force" || goto :fail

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
popd
exit /b 0

:fail
echo.
echo ==================================================
echo  BUILD FAILED - read the first error above
echo  (dist\ is kept on failure so you can look inside)
echo ==================================================
popd
exit /b 1
