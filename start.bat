@echo off
chcp 65001 >nul
title AgentHub
set "AGENTHUB_FROM=%CD%"
cd /d "%~dp0"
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
