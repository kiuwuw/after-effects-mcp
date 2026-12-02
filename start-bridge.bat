@echo off
cd /d "%~dp0"
echo Starting After Effects Gemini Bridge on http://127.0.0.1:3456 ...
node src\bridge-server.js
pause
