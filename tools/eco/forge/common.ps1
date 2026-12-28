# Shared paths/helpers for Moku Forge scripts.
# NOTE: keep every .ps1 in this folder ASCII-only (Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI).

function Get-ForgePaths {
    $ws = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
    $moku = Join-Path $ws '.moku'
    $forge = Join-Path $moku 'forge'
    [pscustomobject]@{
        Workspace = $ws
        Moku      = $moku
        Forge     = $forge
        Gitea     = (Join-Path $forge 'bin\gitea.exe')
        Ini       = (Join-Path $forge 'custom\conf\app.ini')
        Data      = (Join-Path $forge 'data')
        Logs      = (Join-Path $forge 'log')
        Run       = (Join-Path $forge 'run')
        Tmp       = (Join-Path $forge 'tmp')
        HomeDir   = (Join-Path $forge 'data\home')
        PidFile   = (Join-Path $forge 'run\gitea.pid')
        Stdout    = (Join-Path $forge 'log\stdout.log')
        Stderr    = (Join-Path $forge 'log\stderr.log')
        GiteaLog  = (Join-Path $forge 'log\gitea.log')
        ForgeJson = (Join-Path $forge 'FORGE.json')
        TaskName  = 'dsh-moku-forge'
        Url       = 'http://127.0.0.1:3300'
        Port      = 3300
    }
}

function Test-ForgeHealth {
    param([int]$TimeoutSec = 3)
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3300/api/healthz' -TimeoutSec $TimeoutSec
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Get-ForgeHealthObject {
    param([int]$TimeoutSec = 3)
    try {
        return (Invoke-RestMethod -Uri 'http://127.0.0.1:3300/api/healthz' -TimeoutSec $TimeoutSec)
    } catch {
        return $null
    }
}

# Only processes whose executable is OUR .moku\forge\bin\gitea.exe (never touches other gitea instances).
function Get-ForgeProcesses {
    param($Paths)
    $target = [System.IO.Path]::GetFullPath($Paths.Gitea)
    $found = New-Object System.Collections.Generic.List[int]
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name='gitea.exe'" -ErrorAction Stop
        foreach ($p in $procs) {
            $exe = $p.ExecutablePath
            if ($exe -and ([System.IO.Path]::GetFullPath($exe) -ieq $target)) {
                if (-not $found.Contains([int]$p.ProcessId)) { $found.Add([int]$p.ProcessId) }
            }
        }
    } catch { }
    if ($found.Count -eq 0 -and (Test-Path $Paths.PidFile)) {
        $pidTxt = Get-Content $Paths.PidFile -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($pidTxt -match '^\d+$') {
            $pr = Get-Process -Id ([int]$pidTxt) -ErrorAction SilentlyContinue
            if ($pr -and $pr.ProcessName -ieq 'gitea') {
                try {
                    if ([System.IO.Path]::GetFullPath($pr.Path) -ieq $target) {
                        if (-not $found.Contains([int]$pr.Id)) { $found.Add([int]$pr.Id) }
                    }
                } catch { }
            }
        }
    }
    return @($found)
}
