@echo off
title Take DJ Over  ^|  http://127.0.0.1:8099/
cd /d "%~dp0"
start "" "http://127.0.0.1:8099/"
"C:\Program Files\nodejs\node.exe" serve.mjs
pause
