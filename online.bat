@echo off
cd /d "%~dp0"
if not exist node_modules\express call npm install
node online.js
pause
