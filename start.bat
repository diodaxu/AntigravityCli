@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，无法检查依赖或启动程序。
    echo 请先安装 Node.js 18+ ^(https://nodejs.org/^)，然后重新运行 start.bat。
    echo.
    pause
    exit /b 1
)

node "%~dp0start.js" --detached %*
set "EXIT_CODE=%errorlevel%"
if not "%EXIT_CODE%"=="0" (
    echo.
    pause
    exit /b %EXIT_CODE%
)
