# Creates a DeskWA shortcut on the current user's Desktop.
# Right-click this file -> "Run with PowerShell"
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root "desktop\launch-deskwa.bat"
$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop "DeskWA.lnk"

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($shortcutPath)
$sc.TargetPath = $target
$sc.WorkingDirectory = $root
$sc.WindowStyle = 1
$sc.Description = "DeskWA - WhatsApp Business Dashboard"
$sc.IconLocation = "$env:SystemRoot\System32\shell32.dll,220"
$sc.Save()

Write-Host ""
Write-Host "DeskWA shortcut created:" -ForegroundColor Green
Write-Host "  $shortcutPath"
Write-Host ""
Write-Host "Double-click 'DeskWA' on your Desktop to start the dashboard."
Write-Host ""
Read-Host "Press Enter to close"
