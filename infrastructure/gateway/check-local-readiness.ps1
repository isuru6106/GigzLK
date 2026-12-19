# Read-only TCP reachability; does not start services, migrate or enable gates.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$failed = $false
foreach ($port in @(5433,6379,9092,11025,18025,3006,3011,3012,3015,3000,18081,18444)) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $task = $client.ConnectAsync('127.0.0.1', $port)
        if (-not $task.Wait(2000)) { throw 'timeout' }
        $task.GetAwaiter().GetResult()
        Write-Output "TCP $port reachable (not application acceptance)"
    } catch {
        Write-Output "TCP $port unavailable"
        $failed = $true
    } finally { $client.Dispose() }
}
if ($failed) { exit 1 }
Write-Output 'TCP only: complete the migration, grant, TLS and accepting-contract checklist separately.'
