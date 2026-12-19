@echo off
setlocal
set "SOURCE=%~1"
if not defined SOURCE set /p "SOURCE=Paste the full path to your current bot ZIP: "
set "SOURCE=%SOURCE:"=%"
if not exist "%SOURCE%" goto missing
if exist "%~dp0chatloop-webhook-update.zip" goto exists
python -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>&1
if not errorlevel 1 goto python
py -3 -c "import sys; sys.exit(sys.version_info < (3, 9))" >nul 2>&1
if errorlevel 1 goto no_python
py -3 "%~dp0build_webhook_update.py" "%SOURCE%" --output "%~dp0chatloop-webhook-update.zip"
goto finished
:python
python "%~dp0build_webhook_update.py" "%SOURCE%" --output "%~dp0chatloop-webhook-update.zip"
goto finished
:no_python
echo Python 3.9 or newer was not found.
goto end
:missing
echo The bot ZIP or file was not found.
goto end
:exists
echo chatloop-webhook-update.zip already exists. Move or rename it before building again.
goto end
:finished
if errorlevel 1 goto end
echo.
echo Done. Open chatloop-webhook-update.zip in this folder.
:end
pause
