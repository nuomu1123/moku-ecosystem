# Stop ONLY our .moku\forge\bin\gitea.exe instance. Data is never deleted.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths
$pids = @(Get-ForgeProcesses -Paths $paths)
if ($pids.Count -eq 0) {
    Write-Output '[stop] no moku-forge gitea process running'
    if (Test-Path $paths.PidFile) { Remove-Item $paths.PidFile -Force -ErrorAction SilentlyContinue }
    exit 0
}
Write-Output ("[stop] stopping pid(s): {0}" -f ($pids -join ','))
$env:GITEA_WORK_DIR = $paths.Forge
$env:USERPROFILE = $paths.HomeDir
$env:HOME = $paths.HomeDir
if (Test-ForgeHealth -TimeoutSec 2) {
    try { & $paths.Gitea --config $paths.Ini manager shutdown 2>$null | Out-Null } catch { }
}
for ($i = 0; $i -lt 24; $i++) {
    Start-Sleep -Milliseconds 500
    $alive = @(Get-ForgeProcesses -Paths $paths)
    if ($alive.Count -eq 0) { break }
}
$alive = @(Get-ForgeProcesses -Paths $paths)
if ($alive.Count -gt 0) {
    Write-Output ("[stop] graceful shutdown did not finish; forcing pid(s): {0}" -f ($alive -join ','))
    foreach ($procId in $alive) { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Milliseconds 800
}
$left = @(Get-ForgeProcesses -Paths $paths)
if ($left.Count -gt 0) {
    Write-Output ("[stop] ERROR: process still alive: {0}" -f ($left -join ','))
    exit 1
}
if (Test-Path $paths.PidFile) { Remove-Item $paths.PidFile -Force -ErrorAction SilentlyContinue }
try {
    $t = Get-ScheduledTask -TaskName $paths.TaskName -ErrorAction SilentlyContinue
    if ($t -and $t.State -eq 'Running') { Stop-ScheduledTask -TaskName $paths.TaskName -ErrorAction SilentlyContinue }
} catch { }
Write-Output '[stop] stopped (data kept)'
exit 0
