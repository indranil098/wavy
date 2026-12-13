<#
.SYNOPSIS
  Wavy Terminal installer for Windows.

.DESCRIPTION
  Installs Wavy Terminal for the current user - no administrator rights needed.
  After installing, open any terminal and type:

      wavy

  What it does:
    1. Copies the player to %LOCALAPPDATA%\Programs\WavyTerminal
       (from this folder when run in the repo / from the release zip,
        otherwise downloads the latest release package from GitHub).
    2. Downloads the latest yt-dlp.exe into the app's bin folder
       (Wavy Terminal keeps it updated by itself afterwards).
    3. Checks for Node.js, mpv and ffmpeg; installs missing ones with
       winget when available (mpv/ffmpeg are needed for playback/artwork).
    4. Adds the install folder to your user PATH so `wavy` works everywhere,
       and creates a "Wavy Terminal" Start Menu shortcut.

  Your cache, queue and downloads always live in %USERPROFILE%\.wavy-terminal
  and are NOT touched by uninstall (see uninstall.ps1 -PurgeCache).

.PARAMETER InstallDir
  Where to install. Default: %LOCALAPPDATA%\Programs\WavyTerminal

.PARAMETER ZipPath
  Install from a local wavy-terminal-*.zip instead of downloading.

.PARAMETER SkipPath
  Do not modify the user PATH.

.PARAMETER SkipDeps
  Do not try to install missing Node.js / mpv / ffmpeg with winget.

.PARAMETER NoShortcut
  Do not create the Start Menu shortcut.

.EXAMPLE
  irm https://raw.githubusercontent.com/indranil098/wavy/main/terminal/install.ps1 | iex
.EXAMPLE
  .\install.ps1
#>
[CmdletBinding()]
param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\WavyTerminal'),
  [string]$ZipPath,
  [switch]$SkipPath,
  [switch]$SkipDeps,
  [switch]$NoShortcut
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = 'indranil098/wavy'

function Write-Step([string]$Msg) { Write-Host "`n==> $Msg" -ForegroundColor Cyan }
function Write-Ok([string]$Msg)   { Write-Host "    [ok] $Msg" -ForegroundColor Green }
function Write-Warn2([string]$Msg) { Write-Host "    [!]  $Msg" -ForegroundColor Yellow }

# Fail-closed integrity: every downloaded artifact is verified against the
# checksum published next to it before it is used.
function Assert-Sha256([string]$Path, [string]$Expected, [string]$Label) {
  if (-not $Expected) { throw "No checksum published for $Label - refusing to install unverified files." }
  $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $Expected.ToLowerInvariant()) {
    throw "Checksum mismatch for $Label.`n  expected $Expected`n  got      $actual"
  }
  Write-Ok "Checksum verified ($Label)"
}

function Get-Winget([string]$Id, [string]$Label) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Write-Warn2 "winget not found - install $Label manually: https://winget.run/"
    return
  }
  Write-Host "    Installing $Label with winget (may show a UAC prompt)..."
  try {
    winget install -e --id $Id --silent --accept-package-agreements --accept-source-agreements | Out-Null
  } catch {
    Write-Warn2 "$Label install did not finish. Install it manually, then re-run this script."
  }
}

# ---------------------------------------------------------------- source files
Write-Step 'Locating Wavy Terminal files'
$SourceDir = $null
$TempRoot = Join-Path $env:TEMP ("wavy-terminal-install-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $TempRoot -Force | Out-Null

if ($ZipPath) {
  if (-not (Test-Path $ZipPath)) { throw "ZipPath not found: $ZipPath" }
  $extract = Join-Path $TempRoot 'zip'
  Expand-Archive -Path $ZipPath -DestinationPath $extract -Force
  $SourceDir = $extract
} elseif ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot 'wavy-tui.mjs'))) {
  $SourceDir = $PSScriptRoot
  Write-Host '    Using the files next to this script.'
} else {
  Write-Host '    Downloading the latest release package from GitHub...'
  $headers = @{ 'User-Agent' = 'WavyTerminal-Installer' }
  $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $headers
  $asset = $rel.assets | Where-Object { $_.name -match '^wavy-terminal-.*win.*\.zip$' } | Select-Object -First 1
  if (-not $asset) {
    throw "No Windows Wavy Terminal package (wavy-terminal-*-win-x64.zip) in the latest GitHub release yet. Clone https://github.com/$Repo and run terminal\install.ps1 from the repo instead."
  }
  $zipFile = Join-Path $TempRoot $asset.name
  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipFile -Headers $headers
  $sumAsset = $rel.assets | Where-Object { $_.name -eq "$($asset.name).sha256" } | Select-Object -First 1
  if (-not $sumAsset) { throw "No checksum asset for $($asset.name) in this release - refusing to install unverified files." }
  $sumFile = Join-Path $TempRoot "$($asset.name).sha256"
  Invoke-WebRequest -Uri $sumAsset.browser_download_url -OutFile $sumFile -Headers $headers
  $expected = ((Get-Content $sumFile -Raw) -split '\s+')[0]
  Assert-Sha256 $zipFile $expected $asset.name
  $extract = Join-Path $TempRoot 'zip'
  Expand-Archive -Path $zipFile -DestinationPath $extract -Force
  $SourceDir = $extract
}
# Release zips may nest everything under a folder - find wavy-tui.mjs.
if (-not (Test-Path (Join-Path $SourceDir 'wavy-tui.mjs'))) {
  $found = Get-ChildItem -Path $SourceDir -Recurse -Filter 'wavy-tui.mjs' | Select-Object -First 1
  if ($found) { $SourceDir = $found.DirectoryName }
}
if (-not (Test-Path (Join-Path $SourceDir 'wavy-tui.mjs'))) {
  throw "Could not find wavy-tui.mjs in the installation source ($SourceDir)."
}

# ---------------------------------------------------------------- copy files
Write-Step "Installing to $InstallDir"
$BinDir = Join-Path $InstallDir 'bin'
New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
$files = @('*.mjs', 'VERSION', 'README.md', 'wavy.cmd', 'wavy', 'install.ps1', 'install.sh',
           'uninstall.ps1', 'uninstall.sh', 'package.json')
foreach ($pat in $files) {
  Get-ChildItem -Path $SourceDir -Filter $pat -File -ErrorAction SilentlyContinue |
    ForEach-Object { Copy-Item $_.FullName -Destination $InstallDir -Force }
}
# A bundled yt-dlp from a release zip rides along if present.
$bundled = Join-Path $SourceDir 'bin\yt-dlp.exe'
if (Test-Path $bundled) { Copy-Item $bundled -Destination (Join-Path $BinDir 'yt-dlp.exe') -Force }
Write-Ok 'Player files copied'

# ---------------------------------------------------------------- yt-dlp
Write-Step 'Bundling yt-dlp'
$ytDlp = Join-Path $BinDir 'yt-dlp.exe'
if (Test-Path $ytDlp) {
  Write-Ok "yt-dlp already bundled (Wavy Terminal updates it automatically)"
} else {
  try {
    $tmpYt = Join-Path $TempRoot 'yt-dlp.exe.download'
    Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile $tmpYt
    $sums = (Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS').Content
    $expected = $null
    foreach ($line in ($sums -split "`n")) {
      $parts = $line.Trim() -split '\s+'
      if ($parts.Count -ge 2 -and $parts[1] -eq 'yt-dlp.exe') { $expected = $parts[0]; break }
    }
    Assert-Sha256 $tmpYt $expected 'yt-dlp.exe'
    Move-Item $tmpYt $ytDlp -Force
    Write-Ok 'Latest yt-dlp.exe downloaded and verified'
  } catch {
    Write-Warn2 'Could not download and verify yt-dlp.exe - Wavy Terminal will fetch it on first run (needs internet).'
  }
}

# ---------------------------------------------------------------- dependencies
Write-Step 'Checking dependencies (Node.js, mpv, ffmpeg)'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if ($SkipDeps) { Write-Warn2 'Node.js not found. Install Node 18+ from https://nodejs.org/' }
  else { Get-Winget 'OpenJS.NodeJS' 'Node.js' }
}
if (Get-Command node -ErrorAction SilentlyContinue) { Write-Ok "Node $(node --version)" }

$mpvKnown = @(
  (Join-Path $env:ProgramFiles 'MPV Player\mpv.exe'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\mpv.exe')
)
if ((Get-Command mpv -ErrorAction SilentlyContinue) -or ($mpvKnown | Where-Object { Test-Path $_ })) {
  Write-Ok 'mpv found'
} elseif ($SkipDeps) {
  Write-Warn2 'mpv not found. Install it: winget install shinchiro.mpv'
} else {
  Get-Winget 'shinchiro.mpv' 'mpv'
}

if ((Get-Command ffmpeg -ErrorAction SilentlyContinue) -or (Test-Path (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\ffmpeg.exe'))) {
  Write-Ok 'ffmpeg found'
} elseif ($SkipDeps) {
  Write-Warn2 'ffmpeg not found (album art will be procedural). Install it: winget install Gyan.FFmpeg'
} else {
  Get-Winget 'Gyan.FFmpeg' 'ffmpeg'
}

# ---------------------------------------------------------------- PATH + shortcut
if (-not $SkipPath) {
  Write-Step 'Making `wavy` available in every terminal'
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @()
  if ($userPath) { $parts = $userPath -split ';' | Where-Object { $_ } }
  if ($parts -notcontains $InstallDir) {
    [Environment]::SetEnvironmentVariable('Path', (($parts + $InstallDir) -join ';'), 'User')
    Write-Ok "Added $InstallDir to your user PATH"
  } else {
    Write-Ok 'Install folder already on your user PATH'
  }
  if (($env:Path -split ';') -notcontains $InstallDir) { $env:Path = "$env:Path;$InstallDir" }
}

if (-not $NoShortcut) {
  try {
    $programs = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    $lnkPath = Join-Path $programs 'Wavy Terminal.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($lnkPath)
    $lnk.TargetPath = Join-Path $InstallDir 'wavy.cmd'
    $lnk.WorkingDirectory = $env:USERPROFILE
    $lnk.Save()
    Write-Ok 'Start Menu shortcut created ("Wavy Terminal")'
  } catch {
    Write-Warn2 'Could not create the Start Menu shortcut (you can skip it - `wavy` still works).'
  }
}

# ---------------------------------------------------------------- verify
Write-Step 'Verifying'
$launcher = Join-Path $InstallDir 'wavy.cmd'
$version = $null
try { $version = & $launcher --version 2>$null } catch { $version = $null }
if ($version) {
  Write-Ok $version.Trim()
} else {
  Write-Warn2 'Could not run the launcher yet - if Node.js was just installed, open a NEW terminal first.'
}

Remove-Item $TempRoot -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "`n============================================================" -ForegroundColor Cyan
Write-Host '  Wavy Terminal is installed.' -ForegroundColor Green
Write-Host '  Open a NEW terminal window and type:   wavy' -ForegroundColor Cyan
Write-Host '  Then press / to search, Enter to play. Press ? in the app for keys.'
Write-Host '  Cache & downloads live in: ~\.wavy-terminal (shown live in the app)'
Write-Host "============================================================`n"
