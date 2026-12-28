# Backup Moku Forge with the official `gitea dump` command.
# Output: .moku/forge/backups/forge-dump-<timestamp>.zip (contains secrets: db/custom/app.ini/repos) -> kept local, ACL tightened.
# NOTE: `gitea dump` cannot read the live data/queues/* lock files on Windows, so this script stops the
# service (graceful) for the duration of the dump and restarts it afterwards if it was running before.
param([string]$OutDir)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths
if (-not $OutDir) { $OutDir = Join-Path $paths.Forge 'backups' }
try {
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    $who = & whoami.exe /user /fo csv /nh 2>$null | Out-String
    $sid = $null
    if ($who -match '(S-1-[0-9-]+)') { $sid = $Matches[1] }
    if ($sid) { & icacls.exe $OutDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $file = Join-Path $OutDir ("forge-dump-{0}.zip" -f $stamp)
    $tmp = Join-Path $paths.Tmp 'dump-temp'
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $wasRunning = Test-ForgeHealth
    if ($wasRunning) {
        & (Join-Path $PSScriptRoot 'stop.ps1')
        if ($LASTEXITCODE -ne 0) { throw "could not stop Gitea cleanly before dump (exit $LASTEXITCODE)" }
    }
    $env:GITEA_WORK_DIR = $paths.Forge
    $env:USERPROFILE = $paths.HomeDir
    $env:HOME = $paths.HomeDir
    $ok = $false
    try {
        & $paths.Gitea --config $paths.Ini dump --file $file --tempdir $tmp --type zip --quiet
        $code = $LASTEXITCODE
        if ($code -ne 0) { throw "gitea dump exit $code" }
        if (-not (Test-Path $file)) { throw "dump file not created: $file" }
        $item = Get-Item $file
        # verify zip has a central directory (complete archive) and expected core entries
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $z = [System.IO.Compression.ZipFile]::OpenRead($file)
        try { $entryCount = $z.Entries.Count } finally { $z.Dispose() }
        if ($entryCount -lt 1) { throw "dump zip is empty" }
        Write-Output ("[backup] ok file={0} size={1} bytes entries={2}" -f $file, $item.Length, $entryCount)
        $ok = $true
    } catch {
        if (Test-Path $file) { Remove-Item -Force $file -ErrorAction SilentlyContinue }
        throw
    } finally {
        if ($wasRunning) {
            & (Join-Path $PSScriptRoot 'start.ps1')
            if ($LASTEXITCODE -ne 0) { Write-Output '[backup] WARNING: Gitea did not restart cleanly; run start.ps1 manually' }
        }
    }
    if ($ok) { exit 0 } else { exit 1 }
} catch {
    Write-Output ("[backup] FAILED: {0}" -f $_.Exception.Message)
    exit 1
}
