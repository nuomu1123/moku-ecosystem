# One-shot idempotent deployment of Moku Forge (Gitea 28.5.0 single exe + SQLite) on 127.0.0.1:3300.
# Steps: verify/download exe -> sha256 check -> bootstrap-config.mjs -> install-task.ps1 -> start.ps1 -> provision.mjs
param([switch]$SkipProvision)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths
$giteaVersion = '28.5.0'
$giteaUrl = 'https://dl.gitea.com/gitea/28.5.0/gitea-28.5.0-windows-amd64.exe'
$expectedSha = 'e7234d9aacaa93c1802d898eaad750cc28384b71199b4884637df882a170d10f'
$installedJson = Join-Path $paths.Forge 'INSTALLED.json'

try {
    foreach ($d in @($paths.Forge, $paths.Run, $paths.Tmp, (Split-Path $paths.Gitea -Parent), $paths.Logs, $paths.Data)) {
        New-Item -ItemType Directory -Force -Path $d | Out-Null
    }

    $needDownload = $true
    if (Test-Path $paths.Gitea) {
        $hash = (Get-FileHash -Algorithm SHA256 -Path $paths.Gitea).Hash.ToLowerInvariant()
        if ($hash -eq $expectedSha) {
            $needDownload = $false
            Write-Output "[deploy] gitea.exe present, sha256 OK"
        } else {
            throw "existing gitea.exe sha256 mismatch: $hash (expected $expectedSha). Refusing to overwrite; move it aside manually if you intend to re-deploy."
        }
    }

    if ($needDownload) {
        $part = "$($paths.Gitea).part"
        Write-Output "[deploy] downloading $giteaUrl"
        & curl.exe -L --fail --silent --show-error --retry 1 --connect-timeout 30 -o $part $giteaUrl
        if ($LASTEXITCODE -ne 0) {
            if (Test-Path $part) { Remove-Item $part -Force -ErrorAction SilentlyContinue }
            throw "download failed (curl exit $LASTEXITCODE)"
        }
        $hash = (Get-FileHash -Algorithm SHA256 -Path $part).Hash.ToLowerInvariant()
        if ($hash -ne $expectedSha) {
            Remove-Item $part -Force -ErrorAction SilentlyContinue
            throw "downloaded sha256 mismatch: $hash (expected $expectedSha)"
        }
        Move-Item -Force -Path $part -Destination $paths.Gitea
        Write-Output "[deploy] sha256 verified: $hash"
    }

    $verOut = (& $paths.Gitea --version 2>&1 | Out-String).Trim()
    if ($verOut -notmatch [regex]::Escape($giteaVersion)) { throw "unexpected gitea version output: $verOut" }

    [pscustomobject]@{
        version    = $giteaVersion
        url        = $giteaUrl
        sha256     = $expectedSha
        size       = (Get-Item $paths.Gitea).Length
        path       = $paths.Gitea
        verifiedAt = (Get-Date).ToString('o')
    } | ConvertTo-Json | Set-Content -Path $installedJson -Encoding ASCII

    Write-Output '[deploy] bootstrap-config'
    & node (Join-Path $PSScriptRoot 'bootstrap-config.mjs')
    if ($LASTEXITCODE -ne 0) { throw "bootstrap-config.mjs failed (exit $LASTEXITCODE)" }

    Write-Output '[deploy] install-task'
    & (Join-Path $PSScriptRoot 'install-task.ps1')
    if ($LASTEXITCODE -ne 0) { throw "install-task.ps1 failed (exit $LASTEXITCODE)" }

    Write-Output '[deploy] start'
    & (Join-Path $PSScriptRoot 'start.ps1')
    if ($LASTEXITCODE -ne 0) { throw "start.ps1 failed (exit $LASTEXITCODE)" }

    if (-not $SkipProvision) {
        Write-Output '[deploy] provision'
        & node (Join-Path $PSScriptRoot 'provision.mjs')
        if ($LASTEXITCODE -ne 0) { throw "provision.mjs failed (exit $LASTEXITCODE)" }
    }
    Write-Output "[deploy] done: $($paths.Url)"
    exit 0
} catch {
    Write-Output ("[deploy] FAILED: {0}" -f $_.Exception.Message)
    exit 1
}
