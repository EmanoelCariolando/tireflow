# Abre o painel em janela própria; se ele estiver desligado, liga a tarefa do Windows antes.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_-]{1,80}$')][string]$ServiceName,
  [ValidateRange(1024, 65535)][int]$Port = 4280
)

$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port"

function Test-Panel {
  try { (Invoke-RestMethod "$url/api/status" -TimeoutSec 5).serviceName -eq $ServiceName }
  catch { $false }
}

$ready = Test-Panel
if (-not $ready) {
  # No início do Windows a tarefa já está ligando o painel; esta chamada é ignorada nesse caso.
  try { Start-ScheduledTask -TaskName "TireFlow Painel - $ServiceName" } catch { Write-Verbose $_ }
  $deadline = [DateTime]::UtcNow.AddMinutes(2)
  while (-not $ready -and [DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Seconds 2
    $ready = Test-Panel
  }
}
if (-not $ready) {
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show("O painel não ligou. Reinicie o computador e tente de novo. Se continuar, veja logs\control-startup.log na pasta do TireFlow.", 'TireFlow', 'OK', 'Warning')
  exit 1
}

foreach ($name in 'msedge.exe', 'chrome.exe') {
  foreach ($hive in 'HKLM:', 'HKCU:') {
    $browser = (Get-ItemProperty "$hive\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name" -ErrorAction SilentlyContinue).'(default)'
    if ($browser -and (Test-Path -LiteralPath $browser.Trim('"') -PathType Leaf)) {
      Start-Process -FilePath $browser.Trim('"') -ArgumentList "--app=$url"
      exit 0
    }
  }
}
Start-Process $url
