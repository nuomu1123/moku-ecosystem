# Start Moku Forge idempotently: prefer the scheduled task (out-of-session lifetime), else direct hidden launch.
param([switch]$NoWait)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths

if (Test-ForgeHealth) {
    Write-Output ("[start] already healthy: {0}" -f $paths.Url)
    exit 0
}

$task = $null
try { $task = Get-ScheduledTask -TaskName $paths.TaskName -ErrorAction SilentlyContinue } catch { }

$launchedBy = 'direct'
try {
    if ($task) {
        Start-ScheduledTask -TaskName $paths.TaskName -ErrorAction Stop
        $launchedBy = 'task'
        Write-Output ("[start] triggered scheduled task {0}" -f $paths.TaskName)
    } else {
        Write-Output "[start] scheduled task not found; launching gitea hidden directly (run install-task.ps1 for logon autostart)"
        foreach ($d in @($paths.Logs, $paths.Run, $paths.HomeDir)) {
            if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
        }
        $env:GITEA_WORK_DIR = $paths.Forge
        $env:USERPROFILE = $paths.HomeDir
        $env:HOME = $paths.HomeDir
        $p = Start-Process -FilePath $paths.Gitea -ArgumentList @('web', '--config', $paths.Ini) -WorkingDirectory $paths.Forge `
            -WindowStyle Hidden -RedirectStandardOutput $paths.Stdout -RedirectStandardError $paths.Stderr -PassThru
        Set-Content -Path $paths.PidFile -Value $p.Id -Encoding ASCII
        Write-Output ("[start] gitea pid={0}" -f $p.Id)
    }
} catch {
    Write-Output ("[start] FAILED to launch: {0}" -f $_.Exception.Message)
    exit 1
}

if ($NoWait) { exit 0 }
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 750
    if (Test-ForgeHealth -TimeoutSec 2) {
        Write-Output ("[start] healthy ({0}): {1}/api/healthz" -f $launchedBy, $paths.Url)
        exit 0
    }
}
Write-Output "[start] ERROR: not healthy within 45s"
if (Test-Path $paths.Stderr) { Get-Content $paths.Stderr -Tail 15 -ErrorAction SilentlyContinue | ForEach-Object { Write-Output ("  stderr: {0}" -f $_) } }
if (Test-Path $paths.GiteaLog) { Get-Content $paths.GiteaLog -Tail 15 -ErrorAction SilentlyContinue | ForEach-Object { Write-Output ("  gitea: {0}" -f $_) } }
exit 1
