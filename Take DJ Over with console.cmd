@echo off
title Take DJ Over - diagnostics window
cd /d "%~dp0"
if exist "runtime\node.exe" (set "NODE=runtime\node.exe") else (set "NODE=node.exe")
"%NODE%" launch.mjs
echo.
echo Take DJ Over has stopped. Nothing is left running.
pause
