# TIME TABLE — stop the Java server and the portable MySQL instance.
#   powershell -ExecutionPolicy Bypass -File stop.ps1

param(
  [int]$Port = 8090,
  [int]$DbPort = 3307,
  [switch]$KeepDatabase
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$runDir = Join-Path $here '.run'

function Stop-FromPidFile([string]$Name, [string]$Label) {
  $file = Join-Path $runDir "$Name.pid"
  if (-not (Test-Path $file)) { return }
  $entry = Get-Content $file -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($entry -and ($entry -as [int])) {
    $process = Get-Process -Id ([int]$entry) -ErrorAction SilentlyContinue
    if ($process) {
      Write-Host "[stop]   Stopping $Label (pid $($process.Id))"
      Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 700
    }
  }
  Remove-Item $file -ErrorAction SilentlyContinue
}

function Stop-Port([int]$PortNumber, [string]$Label) {
  try {
    $connections = Get-NetTCPConnection -LocalPort $PortNumber -State Listen -ErrorAction Stop
    foreach ($connection in $connections) {
      $process = Get-Process -Id $connection.OwningProcess -ErrorAction SilentlyContinue
      if ($process) {
        Write-Host "[stop]   Stopping $Label on port $PortNumber (pid $($process.Id))"
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
      }
    }
    Start-Sleep -Milliseconds 700
  } catch { # nothing listening
  }
}

Stop-FromPidFile 'server' 'Java server'
Stop-Port $Port 'Java server'

if (-not $KeepDatabase) {
  $base = 'C:\Program Files\MySQL\MySQL Server 8.0'
  $mysqladmin = Join-Path $base 'bin\mysqladmin.exe'
  if (-not (Test-Path $mysqladmin)) {
    $found = Get-ChildItem 'C:\Program Files\MySQL' -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName 'bin\mysqladmin.exe') } |
      Sort-Object Name -Descending | Select-Object -First 1
    if ($found) { $mysqladmin = Join-Path $found.FullName 'bin\mysqladmin.exe' }
  }
  if (Test-Path $mysqladmin) {
    # Try a clean shutdown first so InnoDB flushes properly.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & $mysqladmin -h 127.0.0.1 -P $DbPort -u root --protocol=tcp shutdown 2>$null | Out-Null
    $ErrorActionPreference = $previous

    $dbPidFile = Join-Path $runDir 'mysql.pid'
    $dbPid = $null
    if (Test-Path $dbPidFile) {
      $raw = Get-Content $dbPidFile -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($raw -and ($raw -as [int])) { $dbPid = [int]$raw }
    }
    if ($dbPid) {
      for ($i = 0; $i -lt 60; $i++) {
        if (-not (Get-Process -Id $dbPid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 500
      }
      if (Get-Process -Id $dbPid -ErrorAction SilentlyContinue) {
        Write-Host "[stop]   MySQL did not exit cleanly; forcing pid $dbPid"
      }
    }
  }
  Stop-FromPidFile 'mysql' 'MySQL'
  Stop-Port $DbPort 'MySQL'
}

Write-Host '[stop]   Done. Ports are free.'
