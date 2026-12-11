<#
.SYNOPSIS
  Builds the downloadable Wavy Terminal package for Windows:
  release-dist\wavy-terminal-<version>-win-x64.zip (+ .sha256).

.DESCRIPTION
  Stages the terminal/ folder at the zip root (so wavy.cmd, install.ps1 etc.
  sit next to wavy-tui.mjs), bundles the latest yt-dlp.exe in bin\, syncs
  package.json's version from terminal/VERSION, and zips it up.

  Upload to the GitHub Release for the current tag with:
      gh release upload v<version> release-dist\wavy-terminal-<version>-win-x64.zip release-dist\*.sha256 --clobber

  CI does this automatically - see the `terminal` job in
  .github/workflows/release.yml.
#>
[CmdletBinding()]
param(
  [string]$OutDir = 'release-dist'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$ScriptDir = $PSScriptRoot
if (-not $ScriptDir) { $ScriptDir = (Get-Location).Path }

$Version = (Get-Content (Join-Path $ScriptDir 'VERSION') -Raw).Trim()
if (-not $Version) { throw 'terminal/VERSION is empty' }
$Name = "wavy-terminal-$Version-win-x64"
$Stage = Join-Path $env:TEMP ("wavy-terminal-stage-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$StageRoot = Join-Path $Stage $Name

Write-Host "Packaging $Name ..."
New-Item -ItemType Directory -Path (Join-Path $StageRoot 'bin') -Force | Out-Null

$files = @('*.mjs', 'VERSION', 'README.md', 'wavy.cmd', 'wavy', 'install.ps1', 'install.sh',
           'uninstall.ps1', 'uninstall.sh', 'package.json')
foreach ($pat in $files) {
  Get-ChildItem -Path $ScriptDir -Filter $pat -File -ErrorAction SilentlyContinue |
    ForEach-Object { Copy-Item $_.FullName -Destination $StageRoot -Force }
}

# Keep the npm manifest version in step with VERSION.
$pkgPath = Join-Path $StageRoot 'package.json'
if (Test-Path $pkgPath) {
  $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
  $pkg.version = $Version
  $pkg | ConvertTo-Json | Set-Content $pkgPath -Encoding UTF8
}

# Bundle the latest yt-dlp so first run works even before the auto-updater ticks.
$ytDlp = Join-Path $StageRoot 'bin\yt-dlp.exe'
Write-Host 'Downloading latest yt-dlp.exe ...'
Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile $ytDlp

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$ZipPath = Join-Path $OutDir "$Name.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path (Join-Path $StageRoot '*') -DestinationPath $ZipPath
$hash = (Get-FileHash $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $Name.zip" | Set-Content "$ZipPath.sha256" -Encoding ASCII

$size = [math]::Round((Get-Item $ZipPath).Length / 1MB, 1)
Write-Host "`n[ok] $ZipPath ($size MB)"
Write-Host "[ok] $ZipPath.sha256  ($hash)"
Write-Host "`nContents:"
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
  $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  $zip.Entries | ForEach-Object { Write-Host "  $($_.FullName)" }
  $zip.Dispose()
} catch {
  Write-Host "  (could not list zip contents: $($_.Exception.Message))"
}

Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "`nUpload with:  gh release upload v$Version $ZipPath $ZipPath.sha256 --clobber"
