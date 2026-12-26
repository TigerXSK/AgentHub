@echo off
chcp 65001 >nul
title AgentHub
set "AGENTHUB_FROM=%CD%"
cd /d "%~dp0"
if /i not "%~1"=="uninstall" goto run
rem uninstall deletes this file: the block is read at once, so cmd does not look for it afterwards
(
  where py >nul 2>nul && (py -3 -m agenthub %* || goto end) || (python -m agenthub %* || goto end)
  if exist "%~f0" goto end
  cd /d "%AGENTHUB_FROM%"
  rd "%~dp0." 2>nul
  for %%i in ("%~dp0..") do if /i "%%~nxi"==".agenthub" rd "%%~fi" 2>nul
  (goto) 2>nul & cmd /c exit 0
)
:run
where py >nul 2>nul && (py -3 -m agenthub %* & goto end)
where python >nul 2>nul && (python -m agenthub %* & goto end)
echo.
echo   Python not found. Please install Python 3.8 or later (tick "Add to PATH"):
echo   找不到 Python。請先安裝 Python 3.8 以上（安裝時勾選 Add to PATH）：
echo   https://www.python.org/downloads/
:end
set "code=%errorlevel%"
if not "%code%"=="0" if "%~1"=="" pause
exit /b %code%
