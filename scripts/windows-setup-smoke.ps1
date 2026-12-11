# Smoke test of Ideal Setup on a real Windows machine (CI runner): install with the
# setup, update over it with the package the way electron-updater does, uninstall
# with the setup. Every step must leave Windows in the expected state.
# Usage: pwsh scripts/windows-setup-smoke.ps1 -Version 1.0.0 [-Dist dist]
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Dist = 'dist'
)
$ErrorActionPreference = 'Stop'
$setup = Resolve-Path (Join-Path $Dist "Ideal-Setup-$Version.exe")
$package = Resolve-Path (Join-Path $Dist "Ideal-Package-$Version.exe")
$dir = Join-Path $env:RUNNER_TEMP 'Ideal Smoke\Ideal'
$choices = 'HKCU:\Software\Ideal\Setup'
$menu = 'HKCU:\Software\Classes\Directory\shell\Ideal'
$desktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ideal.lnk'

function Run([string]$exe, [string]$arguments) {
  Write-Host "> $exe $arguments"
  $p = Start-Process -FilePath $exe -ArgumentList $arguments -PassThru
  if (-not $p.WaitForExit(600000)) { throw "$exe did not finish in 10 minutes" }
  if ($p.ExitCode -ne 0) {
    $log = Join-Path $env:TEMP 'ideal-setup-error.txt'
    if (Test-Path $log) { Get-Content $log }
    throw "$exe exited with $($p.ExitCode)"
  }
}
function Check([bool]$ok, [string]$what) {
  if (-not $ok) { throw "FAILED: $what" }
  Write-Host "ok: $what"
}
function UninstallEntry {
  Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
    ForEach-Object { Get-ItemProperty $_.PSPath } |
    Where-Object { $_.DisplayName -like 'Ideal *' }
}

# 1. fresh install through the setup, folder with a space, no .md association
Run $setup "--silent --dir `"$dir`" --no-md"
Check (Test-Path (Join-Path $dir 'Ideal.exe')) 'Ideal.exe installed in the chosen folder'
Check (Test-Path (Join-Path $dir 'resources\setup\ideal-setup.exe')) 'setup window shipped for updates and uninstall'
$entry = UninstallEntry
Check ($null -ne $entry -and $entry.DisplayVersion -eq $Version) "uninstall entry for $Version"
Check (Test-Path $menu) '"Open with Ideal" on folders'
Check ((Get-ItemProperty $choices).md -eq '0') '.md choice remembered'
Check ((Get-ItemProperty $choices).menu -eq '1') 'context menu choice remembered'
Check (Test-Path $desktopLink) 'desktop shortcut'

# 2. auto-update: electron-updater runs the package with --updated /S
Run $package '--updated /S'
Check (Test-Path (Join-Path $dir 'Ideal.exe')) 'Ideal.exe still installed after the update'
Check ((Get-ItemProperty $choices).md -eq '0') 'choices kept across the update'
Check (Test-Path $menu) 'context menu kept across the update'

# 3. uninstall through the setup, with user data
$data = Join-Path $env:APPDATA 'Ideal'
New-Item -ItemType Directory -Force $data | Out-Null
Set-Content (Join-Path $data 'marker.txt') 'x'
Run $setup "--uninstall --silent --dir `"$dir`" --wipe"
if (Test-Path $dir) {
  Write-Host 'left in the install folder:'
  Get-ChildItem -Recurse -Force $dir | ForEach-Object { Write-Host "  $($_.FullName)" }
  Get-Process -Name 'Ideal*' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  running: $($_.Name) $($_.Path) ($($_.Id))" }
}
Check (-not (Test-Path $dir)) 'install folder removed'
Check ($null -eq (UninstallEntry)) 'uninstall entry removed'
Check (-not (Test-Path $menu)) 'context menu removed'
Check (-not (Test-Path $choices)) 'choices removed'
Check (-not (Test-Path $desktopLink)) 'desktop shortcut removed'
Check (-not (Test-Path $data)) 'user data wiped on request'
Write-Host 'Ideal Setup smoke test passed'
