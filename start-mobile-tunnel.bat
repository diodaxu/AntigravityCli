@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 Antigravity Mobile Bridge + Cloudflare 公网隧道...
node mobile-bridge.js --tunnel
pause
