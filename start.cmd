@echo off
cd /d "%~dp0"
node build.mjs
if not exist dist\data\current.json exit /b 1
python -m http.server 9243 --bind 127.0.0.1 --directory dist
pause
