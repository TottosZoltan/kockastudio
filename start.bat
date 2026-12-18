@echo off
cd /d "%~dp0"
if not exist node_modules\express call npm install
rem automatikus LEGO-import: egyszer letolti a bongeszot (a LEGO.com blokkolja a sima lekerest)
if exist node_modules\playwright if not exist .pw-ok (call npx playwright install chromium && echo ok>.pw-ok)
node server.js
pause
