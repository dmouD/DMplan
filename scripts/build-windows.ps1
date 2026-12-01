# Build & Verify DMplan for Windows x64 (MyGo v0.10.0 WebView2, Pure Go)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

$goLocalBin = Join-Path $env:USERPROFILE ".local\go\bin"
$goUserBin = Join-Path $env:USERPROFILE "go\bin"
$currentPaths = @($env:Path -split ';' | Where-Object { $_ -ne "" })
$prependPaths = @()
if (Test-Path $goLocalBin) { $prependPaths += $goLocalBin }
if (Test-Path $goUserBin) { $prependPaths += $goUserBin }
if ($prependPaths.Count -gt 0) {
  $filtered = $currentPaths | Where-Object { $prependPaths -notcontains $_ }
  $env:Path = ($prependPaths + $filtered) -join ';'
}

$env:CGO_ENABLED = "0"
$env:GOPROXY = "https://mirrors.aliyun.com/goproxy/,direct"

Write-Host "[1/4] Running TypeScript & Vitest suite..." -ForegroundColor Cyan
pnpm test -- --run
if ($LASTEXITCODE -ne 0) {
  throw "Vitest suite failed with exit code $LASTEXITCODE"
}

Write-Host "[2/4] Running Go unit tests (CGO_ENABLED=0)..." -ForegroundColor Cyan
go test -count=1 ./...
if ($LASTEXITCODE -ne 0) {
  throw "Go test suite failed with exit code $LASTEXITCODE"
}

Write-Host "[3/4] Building pure-Go MyGo Windows x64 deliverable..." -ForegroundColor Cyan
pnpm run build:win
if ($LASTEXITCODE -ne 0) {
  throw "MyGo Windows build failed with exit code $LASTEXITCODE"
}

$exePath = Join-Path (Get-Location) "build\windows-amd64\DMplan.exe"
if (-not (Test-Path $exePath)) {
  throw "Expected deliverable not found: $exePath"
}

Write-Host "[4/4] Running isolated DMplan --smoke-test verification..." -ForegroundColor Cyan
$smokeOut = Join-Path (Get-Location) "build\smoke-artifacts"
$smokeOutArg = "`"--smoke-out=$smokeOut`""
$proc = Start-Process -FilePath $exePath -ArgumentList @("--smoke-test", $smokeOutArg) -Wait -PassThru
if ($proc.ExitCode -ne 0) {
  throw "Desktop smoke test failed with exit code $($proc.ExitCode)"
}

$reportPath = Join-Path $smokeOut "smoke-report.json"
if (-not (Test-Path $reportPath)) {
  throw "Desktop smoke test did not produce $reportPath"
}

$report = Get-Content -Path $reportPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($report.ok -ne $true) {
  throw "smoke-report.json reported ok=$($report.ok)"
}
if ($report.isElectron -ne $false) {
  throw "smoke-report.json reported unexpected isElectron=$($report.isElectron)"
}

$sizeMb = [Math]::Round((Get-Item $exePath).Length / 1MB, 2)
Write-Host "DMplan Windows build & smoke test succeeded! ($exePath, $sizeMb MB)" -ForegroundColor Green
