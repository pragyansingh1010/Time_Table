# TIME TABLE — one-command local stack
# Starts the portable MySQL instance, applies the schema, compiles the
# Java sources when needed, then starts the HTTP server.
#
#   powershell -ExecutionPolicy Bypass -File start.ps1
#
# Everything can be overridden with environment variables:
#   TT_DB_PORT, TT_DB_USER, TT_DB_PASSWORD, TT_DB_NAME, TT_PORT

param(
  [int]$Port = 8090,
  [int]$DbPort = 3307,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$project = Split-Path -Parent $here
$runDir = Join-Path $here '.run'
$dataDir = Join-Path $here 'mysql\data'
$buildDir = Join-Path $here 'build\classes'
$libDir = Join-Path $here 'lib'
$srcDir = Join-Path $here 'src\timetable'
$schema = Join-Path $here 'schema.sql'
$mysqlIni = Join-Path $here 'mysql\my.ini'

New-Item -ItemType Directory -Force -Path $runDir, $dataDir, $buildDir | Out-Null

function Test-Port([int]$PortNumber) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $PortNumber, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(300)) { return $false }
    $client.EndConnect($iar)
    return $true
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

function Wait-Port([int]$PortNumber, [int]$Seconds) {
  for ($i = 0; $i -lt ($Seconds * 2); $i++) {
    if (Test-Port $PortNumber) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Find-MySqlBase {
  $candidates = @(
    'C:\Program Files\MySQL\MySQL Server 8.0',
    'C:\Program Files\MySQL\MySQL Server 8.4',
    'C:\Program Files\MySQL\MySQL Server 9.0'
  )
  foreach ($candidate in $candidates) {
    if (Test-Path (Join-Path $candidate 'bin\mysqld.exe')) { return $candidate }
  }
  $found = Get-ChildItem 'C:\Program Files\MySQL' -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName 'bin\mysqld.exe') } |
    Sort-Object Name -Descending |
    Select-Object -First 1
  if ($found) { return $found.FullName }
  throw 'MySQL Server was not found. Install MySQL 8.x or set up the database manually (see README.md).'
}

function Find-Tool([string]$Name) {
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }
  if ($env:JAVA_HOME) {
    $candidate = Join-Path $env:JAVA_HOME "bin\$Name.exe"
    if (Test-Path $candidate) { return $candidate }
  }
  throw "$Name was not found. Install a JDK 21+ and make sure it is on PATH."
}

$mysqlBase = Find-MySqlBase
$mysqld = Join-Path $mysqlBase 'bin\mysqld.exe'
$mysql = Join-Path $mysqlBase 'bin\mysql.exe'
$mysqladmin = Join-Path $mysqlBase 'bin\mysqladmin.exe'
$java = Find-Tool 'java'
$javac = Find-Tool 'javac'

$dbUser = if ($env:TT_DB_USER) { $env:TT_DB_USER } else { 'timetable' }
$dbPassword = if ($env:TT_DB_PASSWORD) { $env:TT_DB_PASSWORD } else { 'timetable_dev_pw' }
$dbName = if ($env:TT_DB_NAME) { $env:TT_DB_NAME } else { 'timetable' }

if ($dbName -notmatch '^[A-Za-z0-9_]+$') { throw 'TT_DB_NAME may only contain letters, digits and underscores.' }
if ($dbUser -notmatch '^[A-Za-z0-9_]+$') { throw 'TT_DB_USER may only contain letters, digits and underscores.' }
$dbPasswordSql = $dbPassword.Replace("'", "''")

function Write-MySqlIni {
  $base = $mysqlBase.Replace('\', '/')
  $data = $dataDir.Replace('\', '/')
  $log = (Join-Path $here 'mysql\server.err.log').Replace('\', '/')
  @"
[mysqld]
basedir=$base
datadir=$data
port=$DbPort
bind-address=127.0.0.1
mysqlx=0
skip-log-bin
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
log-error=$log
"@ | Set-Content -Path $mysqlIni -Encoding ASCII
}

Write-MySqlIni

# ---------------------------------------------------------------- MySQL
if (Test-Port $DbPort) {
  Write-Host "[db]     MySQL already listening on 127.0.0.1:$DbPort"
} else {
  if (-not (Test-Path (Join-Path $dataDir 'mysql'))) {
    Write-Host '[db]     First run - creating the portable MySQL data directory...'
    & $mysqld --defaults-file=$mysqlIni --initialize-insecure --console 2>&1 |
      ForEach-Object { Write-Host "         $_" }
    if ($LASTEXITCODE -ne 0) { throw 'MySQL initialisation failed.' }
  }

  Write-Host "[db]     Starting MySQL on 127.0.0.1:$DbPort ..."
  $dbProcess = Start-Process -FilePath $mysqld `
    -ArgumentList "--defaults-file=`"$mysqlIni`"" `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $here 'mysql\server.out.log') `
    -RedirectStandardError (Join-Path $here 'mysql\server.console.log')
  Set-Content -Path (Join-Path $runDir 'mysql.pid') -Value $dbProcess.Id

  if (-not (Wait-Port $DbPort 40)) {
    Write-Host '[db]     MySQL did not start. Last log lines:'
    Get-Content (Join-Path $here 'mysql\server.err.log') -Tail 20 -ErrorAction SilentlyContinue |
      ForEach-Object { Write-Host "         $_" }
    throw 'MySQL failed to start.'
  }
  Write-Host "[db]     MySQL is ready (pid $($dbProcess.Id))"
}

# Create the application database + account once. Re-running is harmless.
$setupSql = @"
CREATE DATABASE IF NOT EXISTS ``$dbName`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$dbUser'@'%' IDENTIFIED BY '$dbPasswordSql';
ALTER USER '$dbUser'@'%' IDENTIFIED BY '$dbPasswordSql';
GRANT ALL PRIVILEGES ON ``$dbName``.* TO '$dbUser'@'%';
FLUSH PRIVILEGES;
"@
& $mysql -h 127.0.0.1 -P $DbPort -u root --protocol=tcp -e $setupSql
if ($LASTEXITCODE -ne 0) {
  Write-Host '[db]     Could not create the application account with the passwordless root account.'
  Write-Host '         If this MySQL instance already has a root password, create the database manually (README.md).'
  throw 'Database account setup failed.'
}

& $mysql -h 127.0.0.1 -P $DbPort -u root --protocol=tcp --default-character-set=utf8mb4 -e "source $($schema.Replace('\','/'))"
if ($LASTEXITCODE -ne 0) { throw 'Applying schema.sql failed.' }
Write-Host "[db]     Schema ready in '$dbName' (user '$dbUser')"

# ---------------------------------------------------------------- compile
$newestSource = Get-ChildItem $srcDir -Filter *.java | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$newestClass = Get-ChildItem $buildDir -Filter *.class -Recurse -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
$needsBuild = (-not $newestClass) -or ($newestSource.LastWriteTime -gt $newestClass.LastWriteTime)

if ($needsBuild) {
  Write-Host '[build]  Compiling the Java server...'
  $sources = Get-ChildItem $srcDir -Filter *.java | ForEach-Object { $_.FullName }
  & $javac -encoding UTF-8 -cp "$libDir\*" -d $buildDir $sources
  if ($LASTEXITCODE -ne 0) { throw 'Compilation failed.' }
  Write-Host '[build]  Classes are up to date'
} else {
  Write-Host '[build]  Classes are up to date'
}

# ---------------------------------------------------------------- server
if (Test-Port $Port) {
  Write-Host "[web]    A server is already listening on 127.0.0.1:$Port"
} else {
  Write-Host "[web]    Starting the TIME TABLE server on 127.0.0.1:$Port ..."
  $env:TT_DB_HOST = '127.0.0.1'
  $env:TT_DB_PORT = "$DbPort"
  $env:TT_DB_NAME = $dbName
  $env:TT_DB_USER = $dbUser
  $env:TT_DB_PASSWORD = $dbPassword
  $env:TT_PORT = "$Port"
  $env:TT_STATIC_DIR = $project

  $serverProcess = Start-Process -FilePath $java `
    -ArgumentList "-cp `"$buildDir;$libDir\*`" timetable.Server" `
    -WorkingDirectory $here -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $here 'server.out.log') `
    -RedirectStandardError (Join-Path $here 'server.err.log')
  Set-Content -Path (Join-Path $runDir 'server.pid') -Value $serverProcess.Id

  if (-not (Wait-Port $Port 40)) {
    Write-Host '[web]    The server did not start. Last error lines:'
    Get-Content (Join-Path $here 'server.err.log') -Tail 25 -ErrorAction SilentlyContinue |
      ForEach-Object { Write-Host "         $_" }
    throw 'The Java server failed to start.'
  }
  Get-Content (Join-Path $here 'server.out.log') -ErrorAction SilentlyContinue |
    ForEach-Object { Write-Host "         $_" }
}

$url = "http://127.0.0.1:$Port/"
Write-Host ''
Write-Host '  TIME TABLE is running.'
Write-Host "  Open:  $url"
Write-Host '  Stop:  powershell -ExecutionPolicy Bypass -File stop.ps1'
Write-Host ''

if (-not $NoBrowser) { Start-Process $url }
