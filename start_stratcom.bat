@echo off
title StratCom
cd /d "%~dp0"
echo Connecting the private phone link (HTTPS 12000 to local 8080)...
tailscale serve --bg --https=12000 http://127.0.0.1:8080
tailscale serve status
echo.
echo Starting StratCom. Keep this window open; closing it stops the link.
".venv\Scripts\python.exe" launch.py
echo.
echo StratCom stopped. Read any error above.
pause
