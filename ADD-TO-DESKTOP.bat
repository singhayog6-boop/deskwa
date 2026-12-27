@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "desktop\create-desktop-shortcut.ps1"
