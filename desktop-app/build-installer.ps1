# Builds "build-setup\ARASGROUP Control Setup <version>.exe".
# 1) electron-builder packs the app (no installer)  2) NSIS makes the installer
# from installer.nsi, which keeps the same Windows identity as 1.0.x so the
# setup upgrades the installed app in place. The uninstall password is read
# from main.js and never printed.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$outDir = "build-verify-$version"
Write-Host "Building ARASGROUP Control $version ..."

npx electron-builder --win --x64 --dir "-c.directories.output=$outDir"
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed" }
$source = Join-Path $PSScriptRoot "$outDir\win-unpacked"
if (-not (Test-Path (Join-Path $source 'ARASGROUP Control.exe'))) { throw "Packed app not found in $source" }

$makensis = @(
  (Get-Command makensis -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source),
  "${env:ProgramFiles(x86)}\NSIS\makensis.exe",
  "$env:ProgramFiles\NSIS\makensis.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
# electron-builder keeps its own copy of NSIS in its cache (used for 1.0.x)
if (-not $makensis) {
  $cache = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\nsis'
  if (Test-Path $cache) {
    $makensis = Get-ChildItem -Path $cache -Recurse -Filter makensis.exe -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -notmatch 'nsis-resources' } |
      Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  }
}
$makensis = @($makensis) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $makensis) { throw "NSIS (makensis.exe) not found. Install it from https://nsis.sourceforge.io/Download" }

$m = Select-String -Path main.js -Pattern "const ADMIN_PASSWORD = '([^']+)'"
if (-not $m) { throw "ADMIN_PASSWORD not found in main.js" }
$pw = $m.Matches[0].Groups[1].Value

New-Item -ItemType Directory -Force build-setup | Out-Null
& $makensis /V2 "/DVERSION=$version" "/DSOURCE_DIR=$source" "/DUNINSTALL_PASSWORD=$pw" installer.nsi
if ($LASTEXITCODE -ne 0) { throw "makensis failed" }
$pw = $null

Write-Host ""
Write-Host "Installer ready: $PSScriptRoot\build-setup\ARASGROUP Control Setup $version.exe" -ForegroundColor Green
