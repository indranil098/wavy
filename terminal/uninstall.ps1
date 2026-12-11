<#
.SYNOPSIS
  Uninstalls Wavy Terminal (current user).

.DESCRIPTION
  Removes the install folder (%LOCALAPPDATA%\Programs\WavyTerminal), the
  Start Menu shortcut, and the install folder's entry in your user PATH.

  Your cache, queue history and pinned downloads in
  %USERPROFILE%\.wavy-terminal are KEPT by default. Pass -PurgeCache to
  delete them too.

.PARAMETER InstallDir
  The folder install.ps1 used. Default matches the installer.

.PARAMETER PurgeCache
  Also delete %USERPROFILE%\.wavy-terminal (cache, queue, pinned songs).

.PARAMETER SkipPath
  Leave the user PATH untouched.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\WavyTerminal'),
  [switch]$PurgeCache,
  [switch]$SkipPath
)

$ErrorActionPreference = 'Continue'

if (Test-Path $InstallDir) {
  Remove-Item $InstallDir -Recurse -Force
  Write-Host "[ok] Removed $InstallDir"
} else {
  Write-Host "[!] $InstallDir not found (already uninstalled?)"
}

$lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Wavy Terminal.lnk'
if (Test-Path $lnk) {
  Remove-Item $lnk -Force
  Write-Host '[ok] Removed Start Menu shortcut'
}

if (-not $SkipPath) {
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($userPath) {
    $parts = $userPath -split ';' | Where-Object { $_ -and $_ -ne $InstallDir }
    [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
    Write-Host '[ok] Removed the install folder from your user PATH'
  }
}

$cache = Join-Path $env:USERPROFILE '.wavy-terminal'
if ($PurgeCache) {
  if (Test-Path $cache) {
    Remove-Item $cache -Recurse -Force
    Write-Host "[ok] Deleted cache: $cache"
  }
} else {
  Write-Host "Kept your cache and downloads in $cache"
  Write-Host 'Re-run with -PurgeCache to delete those too.'
}

Write-Host "`nWavy Terminal uninstalled. (`wavy` will stop resolving once you open a new terminal.)"
