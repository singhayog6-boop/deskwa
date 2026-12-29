# DeskWA desktop launcher (PowerShell)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
Write-Host ""
Write-Host " DeskWA - WhatsApp Business Dashboard" -ForegroundColor Green
Write-Host " -------------------------------------"
Write-Host ""

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js not found. Install Node.js 22.12+ from https://nodejs.org (required by better-sqlite3)" -ForegroundColor Red
  Read-Host "Press Enter to exit"
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Write-Host "[DeskWA] Installing dependencies (first run)..."
  npm install
  if ($LASTEXITCODE -ne 0) { Read-Host "npm install failed. Press Enter to exit"; exit 1 }
}

if (-not $env:PORT) { $env:PORT = "3000" }

Write-Host "[DeskWA] Starting server on http://localhost:$env:PORT ..."
$launchPort = $env:PORT
Start-Job -ScriptBlock { param($p) Start-Sleep -Seconds 3; Start-Process "http://localhost:$p" } -ArgumentList $launchPort | Out-Null
npm run dev
