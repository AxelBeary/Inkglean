@echo off
rem Inkglean Windows start launcher. Keep ASCII and CRLF.
if exist "%~dp0install.mjs" goto checknode

echo.
echo [Missing files] Cannot find install.mjs.
echo Extract the entire ZIP, then run this file inside the extracted folder.
echo.
pause
exit /b 1

:checknode
where node >nul 2>nul
if not errorlevel 1 goto run

echo.
echo [Node.js missing] Install Node.js 26 LTS, then run this file again.
echo Run install.bat first to complete installation.
echo.
pause
exit /b 1

:run
node --no-deprecation "%~dp0install.mjs" --start %*
if not errorlevel 1 goto ok

echo.
echo Startup failed. Check the messages above and try again.
pause
exit /b 1

:ok
pause
