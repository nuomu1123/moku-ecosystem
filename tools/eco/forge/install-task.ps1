# Register the per-user logon scheduled task "dsh-moku-forge" (hidden window, unlimited run time, auto-restart on crash).
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
$paths = Get-ForgePaths
$taskName = $paths.TaskName
$ps = (Get-Command powershell.exe).Source
$taskHost = Join-Path $PSScriptRoot 'task-host.ps1'
$taskArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$taskHost`""
if ($env:USERDOMAIN) { $user = "$env:USERDOMAIN\$env:USERNAME" } else { $user = $env:USERNAME }

$registered = $false
try {
    $action = New-ScheduledTaskAction -Execute $ps -Argument $taskArgs -WorkingDirectory $paths.Forge
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
        -Description 'Moku Forge (Gitea) local service - http://127.0.0.1:3300' -Force | Out-Null
    $registered = $true
} catch {
    Write-Output ("[install-task] Register-ScheduledTask failed: {0}; falling back to schtasks.exe" -f $_.Exception.Message)
    $tr = "`"$ps`" $taskArgs"
    & schtasks.exe /Create /TN $taskName /TR $tr /SC ONLOGON /RL LIMITED /F | Out-Host
    if ($LASTEXITCODE -eq 0) { $registered = $true } else { Write-Output ("[install-task] FAILED: schtasks.exe exit {0}" -f $LASTEXITCODE); exit 1 }
}

if ($registered) {
    try {
        $t = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
        # Guarantee no 72h task-scheduler kill (ExecutionTimeLimit must be PT0S).
        if ($t.Settings.ExecutionTimeLimit -and $t.Settings.ExecutionTimeLimit -ne 'PT0S') {
            $s = $t.Settings
            $s.ExecutionTimeLimit = 'PT0S'
            Set-ScheduledTask -TaskName $taskName -Settings $s | Out-Null
            $t = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
        }
        Write-Output ("[install-task] task={0} state={1} user={2} execLimit={3} trigger=AtLogOn" -f $t.TaskName, $t.State, $t.Principal.UserId, $t.Settings.ExecutionTimeLimit)
    } catch {
        Write-Output ("[install-task] WARNING: task registered but could not inspect/fix settings: {0}" -f $_.Exception.Message)
    }
}
exit 0
