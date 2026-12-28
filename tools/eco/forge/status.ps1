# Show Moku Forge status. Exit 0 only if healthz passes.
param([switch]$Json)
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths
$pids = @(Get-ForgeProcesses -Paths $paths)
$healthObj = Get-ForgeHealthObject -TimeoutSec 3
$healthy = ($null -ne $healthObj)
$version = $null
if ($healthy) {
    try { $version = (Invoke-RestMethod -Uri "$($paths.Url)/api/v1/version" -TimeoutSec 3).version } catch { }
}
$listen = @()
try {
    $listen = @(Get-NetTCPConnection -State Listen -LocalPort $paths.Port -ErrorAction Stop | ForEach-Object { "{0}:{1}" -f $_.LocalAddress, $_.LocalPort })
} catch { }
$taskInfo = $null
try {
    $t = Get-ScheduledTask -TaskName $paths.TaskName -ErrorAction Stop
    $taskInfo = [pscustomobject]@{
        name      = $t.TaskName
        state     = [string]$t.State
        userId    = $t.Principal.UserId
        execLimit = $t.Settings.ExecutionTimeLimit
        lastResult = $t.LastTaskResult
        trigger   = 'AtLogOn'
    }
} catch { }
$res = [pscustomobject]@{
    ok            = $healthy
    url           = $paths.Url
    healthz       = $healthy
    giteaVersion  = $version
    pids          = $pids
    listening     = $listen
    localOnly     = (($listen.Count -gt 0) -and (@($listen | Where-Object { $_ -notlike '127.0.0.1:*' }).Count -eq 0))
    scheduledTask = $taskInfo
    taskName      = $paths.TaskName
    appIni        = (Test-Path $paths.Ini)
    forgeJson     = (Test-Path $paths.ForgeJson)
    dataDir       = $paths.Data
    logDir        = $paths.Logs
}
if ($Json) {
    $res | ConvertTo-Json -Depth 6
} else {
    Write-Output ("[status] healthy={0} url={1} version={2}" -f $res.ok, $res.url, $res.giteaVersion)
    Write-Output ("[status] pids={0} listening={1} localOnly={2}" -f (($pids -join ',')), (($listen -join ',')), $res.localOnly)
    if ($taskInfo) {
        Write-Output ("[status] task={0} state={1} user={2} execLimit={3} lastResult={4}" -f $taskInfo.name, $taskInfo.state, $taskInfo.userId, $taskInfo.execLimit, $taskInfo.lastResult)
    } else {
        Write-Output ("[status] task={0} NOT REGISTERED" -f $paths.TaskName)
    }
    Write-Output ("[status] appIni={0} forgeJson={1} dataDir={2}" -f $res.appIni, $res.forgeJson, $res.dataDir)
}
if ($healthy) { exit 0 } else { exit 1 }
