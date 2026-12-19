@echo off
setlocal
cd /d "%~dp0"
where npx >nul 2>&1
if errorlevel 1 goto no_node
set "WORKER_NAME="
set /p "WORKER_NAME=Worker name [chatloop-avatar]: "
if not defined WORKER_NAME set "WORKER_NAME=chatloop-avatar"
call npx --yes wrangler@4 deploy --name "%WORKER_NAME%"
if errorlevel 1 goto failed
echo.
echo Copy the public workers.dev URL shown above for the bot updater.
goto end
:no_node
echo Node.js with npm is required. Install a current Node.js LTS release first.
goto end
:failed
echo Deployment did not finish. Check the message above.
:end
pause
