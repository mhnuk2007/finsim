# Local verification for FinSim contributors.
#
# Runs the same core checks CI enforces on every pull request:
#   1. Spotless formatting check (.\gradlew.bat spotlessCheck)
#   2. Gradle tests (.\gradlew.bat test)
#   3. DCO sign-off on the latest commit (git commit -s)
#   4. Web Simulation Cockpit checks (web/: typecheck, Vitest, Vite build) when npm is available
#
# Usage (from anywhere inside the repository):
#   .\scripts\verify.ps1
#
# The script stops at the first failing check and exits with code 1.
# Gradle and npm output are shown as-is so failures can be investigated directly.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Always run from the repository root, wherever the script is invoked from.
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "== [1/4] Formatting check (.\gradlew.bat spotlessCheck) =="
& .\gradlew.bat spotlessCheck
if ($LASTEXITCODE -ne 0) {
    Write-Host "Formatting check failed." -ForegroundColor Red
    Write-Host "Run .\gradlew.bat spotlessApply to fix formatting issues." -ForegroundColor Red
    exit 1
}
Write-Host "Formatting check passed."

Write-Host "== [2/4] Tests (.\gradlew.bat test) =="
& .\gradlew.bat test
if ($LASTEXITCODE -ne 0) {
    Write-Host "Tests failed." -ForegroundColor Red
    Write-Host "Inspect the Gradle test output above to find the failing test." -ForegroundColor Red
    exit 1
}
Write-Host "Tests passed."

Write-Host "== [3/4] DCO sign-off check =="
$signedOff = git log -1 --format=%B | Select-String -Pattern '^Signed-off-by: ' -Quiet
if (-not $signedOff) {
    Write-Host "DCO sign-off is missing." -ForegroundColor Red
    Write-Host "Use git commit --amend -s to add a sign-off to your latest commit." -ForegroundColor Red
    exit 1
}
Write-Host "DCO sign-off present."

Write-Host "== [4/4] Web Cockpit checks (web/) =="
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npmCmd) {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
}
if (-not $npmCmd) {
    Write-Host "Skipping web/ checks: npm is not installed (install Node.js 22+ to run Cockpit checks locally)." -ForegroundColor Yellow
} elseif (Test-Path (Join-Path $RepoRoot "web\package.json")) {
    Push-Location (Join-Path $RepoRoot "web")
    try {
        if (-not (Test-Path "node_modules")) {
            & $npmCmd.Source ci
            if ($LASTEXITCODE -ne 0) { exit 1 }
        }
        & $npmCmd.Source run typecheck
        if ($LASTEXITCODE -ne 0) { exit 1 }
        & $npmCmd.Source run test
        if ($LASTEXITCODE -ne 0) { exit 1 }
        & $npmCmd.Source run build
        if ($LASTEXITCODE -ne 0) { exit 1 }
    } finally {
        Pop-Location
    }
    Write-Host "Web Cockpit checks passed."
}

Write-Host "All local verification checks passed."
