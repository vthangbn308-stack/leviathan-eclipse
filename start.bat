@echo off
chcp 65001 >nul
cd /d "%~dp0"
title LEVIATHAN-ECLIPSE // Local Preview

if not exist "node_modules" (
  echo [1/3] Dang cai dat thu vien npm...
  call npm install
  if errorlevel 1 goto :error
)

if not exist "dist\index.html" (
  echo [2/3] Dang build ban production...
  call npm run build
  if errorlevel 1 goto :error
)

echo [3/3] Dang khoi dong server xem truoc tai http://127.0.0.1:4173/ ...
start "" "http://127.0.0.1:4173/"
call npx vite preview --host 127.0.0.1 --port 4173 --strictPort
goto :eof

:error
echo Co loi xay ra khi khoi dong du an.
pause
exit /b 1
