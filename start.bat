@echo off
chcp 65001 >nul
echo ========================================
echo   兼职管家 PWA 应用
echo ========================================
echo.
echo 正在启动本地服务器...
cd /d "%~dp0"
start "" "C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2\node.exe" server.js
timeout /t 3 /nobreak >nul
echo.
echo 正在启动公网隧道...
start "" "C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2\node.exe" tunnel.js
echo.
echo ========================================
echo   启动完成！公网地址会在隧道窗口中显示
echo   浏览器打开: http://localhost:3000
echo ========================================
pause
