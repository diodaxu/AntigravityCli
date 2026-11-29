<#
.SYNOPSIS
  Install or remove an auto-start background Windows Scheduled Task for Antigravity Mobile Bridge (headless mode).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\install-windows-autostart.ps1 -Name "GPU-Workstation" -Port 3789 -PublicUrl "https://gpu1.yourdomain.com" -TunnelToken "<cf-token>"
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\install-windows-autostart.ps1 -Name "Home-PC" -Port 3789 -Tunnel
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\deploy\install-windows-autostart.ps1 -Name "GPU-Workstation" -Uninstall
#>
param(
  [string]$Name = $env:COMPUTERNAME,
  [int]$Port = 3789,
  [string]$PublicUrl = '',
  [string]$TunnelToken = '',
  [switch]$Tunnel,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$BridgeJs = Join-Path $RepoRoot 'mobile-bridge.js'
$SafeTaskSuffix = ($Name -replace '[^a-zA-Z0-9_-]', '_')
$TaskName = "AntigravityMobileBridge_$SafeTaskSuffix"

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[OK] Removed Scheduled Task: $TaskName"
  exit 0
}

$NodeExe = (Get-Command node.exe -ErrorAction Stop).Source
if (-not (Test-Path $BridgeJs)) { throw "Cannot find $BridgeJs" }

$argList = @("`"$BridgeJs`"", '--name', "`"$Name`"", '--port', "$Port")
if ($PublicUrl) { $argList += @('--public-url', "`"$PublicUrl`"") }
if ($TunnelToken) { $argList += @('--tunnel-token', "`"$TunnelToken`"") }
if ($Tunnel) { $argList += '--tunnel' }
$argStr = $argList -join ' '

$Action = New-ScheduledTaskAction -Execute $NodeExe -Argument $argStr -WorkingDirectory $RepoRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Days 365) `
  -Hidden

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Host ""
Write-Host "[SUCCESS] Installed Windows Auto-Start Task: $TaskName"
Write-Host "  Node      : $NodeExe"
Write-Host "  Arguments : $argStr"
Write-Host ""
Write-Host "Start immediately with:"
Write-Host "  Start-ScheduledTask -TaskName `"$TaskName`""
Write-Host "Or print pairing QR / token once in foreground:"
Write-Host "  node `"$BridgeJs`" $argStr"
