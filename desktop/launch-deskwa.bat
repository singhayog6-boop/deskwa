@echo off
setlocal
cd /d "%~dp0\.."
title DeskWA - WhatsApp Business Dashboard

echo.
echo  DeskWA - WhatsApp Business Dashboard
echo  -------------------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Install Node.js 22.12+ from https://nodejs.org ^(required by better-sqlite3^) and try again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [DeskWA] Installing dependencies on first run...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not defined PORT set PORT=3000

echo [DeskWA] Starting server on http://localhost:%PORT% ...
echo [DeskWA] A browser window will open when the server is ready.
echo [DeskWA] Press Ctrl+C to stop.
echo.

start "" powershell -NoProfile -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:%PORT%'"

call npm run dev
if errorlevel 1 (
  echo.
  echo [ERROR] DeskWA server exited with an error.
  pause
)
