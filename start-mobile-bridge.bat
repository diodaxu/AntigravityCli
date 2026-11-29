@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 Antigravity Mobile Bridge（独立无窗口后台服务）...
node mobile-bridge.js
pause
