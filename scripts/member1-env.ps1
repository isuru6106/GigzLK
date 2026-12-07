# Dot-source from the repository root: . .\scripts\member1-env.ps1
$member1Root = Split-Path -Parent $PSScriptRoot
$member1Node = Join-Path $member1Root '.local-tools\node-v24.23.0-win-x64'
if (-not (Test-Path -LiteralPath (Join-Path $member1Node 'node.exe'))) {
    throw 'Portable Node 24.23.0 is missing. Follow docs/setup/member1-windows.md.'
}
$env:PATH = "$member1Node;C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;" + $env:PATH
$env:NODE_USE_SYSTEM_CA = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $member1Root '.local-tools\playwright'
Write-Host 'Member 1 terminal ready: Node 24.23.0, npm 11.21.3; TLS verification enabled.'
