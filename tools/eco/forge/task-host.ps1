# Scheduled-task action: run Gitea in the foreground so Task Scheduler owns the process lifetime.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths

try {
    foreach ($d in @($paths.Forge, $paths.Logs, $paths.Run, $paths.HomeDir)) {
        if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
    }
    if (-not (Test-Path $paths.Gitea)) { throw "gitea.exe not found: $($paths.Gitea)" }
    if (-not (Test-Path $paths.Ini)) { throw "app.ini not found: $($paths.Ini)" }

    # Isolate the server's home dir inside .moku/forge/data/home (SSH key rewrite etc. never touches the user profile).
    $env:GITEA_WORK_DIR = $paths.Forge
    $env:USERPROFILE = $paths.HomeDir
    $env:HOME = $paths.HomeDir

    $giteaArgs = @('web', '--config', $paths.Ini)
    $p = Start-Process -FilePath $paths.Gitea -ArgumentList $giteaArgs -WorkingDirectory $paths.Forge `
        -WindowStyle Hidden -RedirectStandardOutput $paths.Stdout -RedirectStandardError $paths.Stderr -PassThru
    Set-Content -Path $paths.PidFile -Value $p.Id -Encoding ASCII
    Write-Output ("[moku-forge] gitea started pid={0}" -f $p.Id)
    $p.WaitForExit()
    $code = $p.ExitCode
    if (Test-Path $paths.PidFile) {
        $cur = Get-Content $paths.PidFile -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cur -eq [string]$p.Id) { Remove-Item $paths.PidFile -Force -ErrorAction SilentlyContinue }
    }
    Write-Output ("[moku-forge] gitea exited code={0}" -f $code)
    exit $code
} catch {
    Write-Output ("[moku-forge] task-host failed: {0}" -f $_.Exception.Message)
    exit 1
}
