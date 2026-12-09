@echo off
cd /d "%~dp0"
set PORT=8080
set TARGET=http://10.116.1.200

start "" "http://localhost:%PORT%"
python server.py --port %PORT% --target %TARGET%
pause
