# Build & Package DMplan for Windows x64 (NSIS Setup EXE + Portable EXE)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"

Write-Host "[1/3] Running TypeScript typecheck & Vitest suite..." -ForegroundColor Cyan
pnpm test
pnpm run build:web

Write-Host "[2/3] Packaging native Windows DMplan desktop installers..." -ForegroundColor Cyan
pnpm exec electron-builder --win nsis portable --x64

Write-Host "[3/3] Running headless Electron desktop smoke verification..." -ForegroundColor Cyan
$smokeOut = Join-Path (Get-Location) "dist-release\smoke-artifacts"
$proc = Start-Process -FilePath ".\dist-release\win-unpacked\DMplan.exe" -ArgumentList @("--smoke-test", "--smoke-out=$smokeOut") -Wait -PassThru
if ($proc.ExitCode -ne 0) {
  throw "Desktop smoke test failed with exit code $($proc.ExitCode)"
}
if (-not (Test-Path "$smokeOut\desktop-smoke.json")) {
  throw "Desktop smoke test did not produce desktop-smoke.json"
}
Write-Host "DMplan Windows build & smoke test succeeded!" -ForegroundColor Green
