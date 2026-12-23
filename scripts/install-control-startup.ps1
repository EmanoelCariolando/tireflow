[CmdletBinding()]
param(
  [string]$ProjectDirectory = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$user = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Abra o PowerShell como Administrador na conta que usa o painel.'
}

function Invoke-Checked([scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "Falhou ($LASTEXITCODE): $Command" }
}

function New-PanelTaskAction([string]$Command) {
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Command))
  $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  New-ScheduledTaskAction -Execute $powerShell -WorkingDirectory $root `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $encoded"
}

$root = (Resolve-Path -LiteralPath $ProjectDirectory).Path.TrimEnd('\')
$config = Get-Content -LiteralPath (Join-Path $root 'control.config.json') -Raw | ConvertFrom-Json
$service = $config.serviceName
$port = if ($null -eq $config.port) { 4280 } else { $config.port }
if ($service -notmatch '^[A-Za-z0-9_-]{1,80}$' -or $port -notmatch '^\d{4,5}$' -or [int]$port -lt 1024 -or [int]$port -gt 65535) {
  throw 'Confira o nome do servico e a porta de control.config.json.'
}

$installedService = Get-CimInstance Win32_Service -Filter "Name='$service'"
if (-not $installedService -or $installedService.PathName.Trim('"') -ine $config.nssmPath -or
    -not (Test-Path -LiteralPath $config.nssmPath -PathType Leaf)) {
  throw 'O servico NSSM configurado nao corresponde ao servico do Windows.'
}
$parameters = Get-ItemProperty -LiteralPath "HKLM:\SYSTEM\CurrentControlSet\Services\$service\Parameters"
$node = $parameters.Application
if ($parameters.AppDirectory.TrimEnd('\') -ine $root -or $parameters.AppParameters.Trim('"') -ine (Join-Path $root 'dist\index.js') -or
    -not (Test-Path -LiteralPath $node -PathType Leaf)) {
  throw 'O servico ou o executavel Node pertence a outra instalacao do TireFlow.'
}

$panelTask = "TireFlow Painel - $service"
$browserTask = "TireFlow Abrir Painel - $service"
$existingPanel = Get-ScheduledTask -TaskName $panelTask -ErrorAction SilentlyContinue
if ($existingPanel.State -ne 'Running' -and (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)) {
  throw 'Feche o terminal que executa o painel atual e repita a instalacao.'
}

Push-Location -LiteralPath $root
try {
  $activationPending = 'logs\control-startup-activation.pending'
  if ((Test-Path -LiteralPath $activationPending) -or -not (Test-Path -LiteralPath 'dist\control\applyUpdate.js' -PathType Leaf)) {
    if ((Get-Service -Name $service).Status -ne 'Stopped') {
      throw 'Pare o bot pelo painel antigo antes da primeira ativacao.'
    }
    if ((Invoke-Checked { git branch --show-current }) -ne 'master' -or
        (Invoke-Checked { git status --porcelain --untracked-files=no })) {
      throw 'A primeira ativacao exige a branch master sem alteracoes em arquivos rastreados.'
    }

    $firstUpdate = '06dd570206d13b8badf6bb7a07deff65471a5417'
    Invoke-Checked { git fetch --no-tags origin master }
    Invoke-Checked { git merge-base --is-ancestor $firstUpdate FETCH_HEAD }
    $needsFirstUpdate = -not (Test-Path -LiteralPath 'src\control\applyUpdate.ts' -PathType Leaf)
    if ($needsFirstUpdate) {
      Invoke-Checked { git merge-base --is-ancestor HEAD $firstUpdate }
    } else {
      Invoke-Checked { git merge-base --is-ancestor HEAD FETCH_HEAD }
    }

    if (Test-Path -LiteralPath 'data\tireflow.db.backup.tireflow-lock' -PathType Leaf) {
      @'
import { resolve } from 'node:path';
import { removeDeadDatabaseLock } from './src/database/maintenanceLock.ts';
await removeDeadDatabaseLock(resolve('data', 'tireflow.db.backup'));
'@ | & $node --import tsx --input-type=module
      if ($LASTEXITCODE -ne 0) { throw 'O bloqueio de backup permanece. Confira o erro acima.' }
    }
    Invoke-Checked { npm.cmd run backup }
    New-Item -ItemType Directory -Path (Join-Path $root 'logs') -Force | Out-Null
    New-Item -ItemType File -Path $activationPending -Force | Out-Null
    if ($needsFirstUpdate) {
      Invoke-Checked { git merge --ff-only --no-autostash --no-overwrite-ignore $firstUpdate }
    }
    Invoke-Checked { npm.cmd ci --include=dev }
    Invoke-Checked { npm.cmd run prisma:generate }
    Invoke-Checked { npm.cmd run build }
    Invoke-Checked { npm.cmd run prisma:migrate:deploy }
    Invoke-Checked { npm.cmd run check:runtime }
    Remove-Item -LiteralPath $activationPending
  }

  $entry = (Resolve-Path -LiteralPath 'dist\control\index.js').Path
  New-Item -ItemType Directory -Path (Join-Path $root 'logs') -Force | Out-Null
  $log = Join-Path $root 'logs\control-startup.log'
  $panelCommand = "& '{0}' '{1}' *>> '{2}'; exit `$LASTEXITCODE" -f `
    $node.Replace("'", "''"), $entry.Replace("'", "''"), $log.Replace("'", "''")
  $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $openArguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -ServiceName {1} -Port {2}' -f `
    (Join-Path $root 'scripts\open-control.ps1'), $service, $port
  $browserAction = New-ScheduledTaskAction -Execute $powerShell -WorkingDirectory $root -Argument $openArguments
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
  $panelPrincipal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Highest
  $browserPrincipal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
  $panelSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  $browserSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 3) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew

  Register-ScheduledTask -TaskName $panelTask -Action (New-PanelTaskAction $panelCommand) `
    -Trigger $trigger -Principal $panelPrincipal -Settings $panelSettings -Force | Out-Null
  Register-ScheduledTask -TaskName $browserTask -Action $browserAction `
    -Trigger $trigger -Principal $browserPrincipal -Settings $browserSettings -Force | Out-Null

  # One icon per installation, so two stores on the same computer do not overwrite each other.
  $label = ('TireFlow ' + ($service -replace '^TireFlow[-_]?', '')).Trim()
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) "$label.lnk"))
  $shortcut.TargetPath = $powerShell
  $shortcut.Arguments = $openArguments
  $shortcut.WorkingDirectory = $root
  $shortcut.IconLocation = Join-Path $root 'resources\tireflow.ico'
  $shortcut.WindowStyle = 7
  $shortcut.Save()

  Start-ScheduledTask -TaskName $panelTask
  Start-ScheduledTask -TaskName $browserTask
  Write-Host "Painel configurado: abre ao entrar no Windows e pelo icone '$label' na area de trabalho."
}
finally {
  Pop-Location
}
