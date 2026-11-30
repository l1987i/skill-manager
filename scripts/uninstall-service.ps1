$ErrorActionPreference = 'Stop'

$Label = 'CodexSkillManager'
$ScriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepositoryRoot = Split-Path -Parent $ScriptDirectory
$ServerEntry = Join-Path $RepositoryRoot 'dist/server/index.js'
$StartupDirectory = [Environment]::GetFolderPath('Startup')
$LauncherPath = Join-Path $StartupDirectory "$Label.cmd"
$DataDirectory = if ($env:APPDATA) {
  Join-Path $env:APPDATA 'Codex Skill Manager'
} else {
  Join-Path $env:USERPROFILE 'AppData\Roaming\Codex Skill Manager'
}

$purgeData = $args -contains '--purge-data'

function Fail([string]$Message) {
  Write-Error "卸载失败：$Message"
  exit 1
}

if ($env:OS -ne 'Windows_NT') { Fail '此脚本仅支持 Windows。' }

if (Test-Path -LiteralPath $LauncherPath) {
  $existing = Get-Content -LiteralPath $LauncherPath -Raw
  if ($existing -notlike "*$ServerEntry*") {
    Fail "启动项不属于当前项目，拒绝删除：$LauncherPath"
  }
  Remove-Item -LiteralPath $LauncherPath -Force
}

$running = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*$ServerEntry*" }
foreach ($process in $running) {
  Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
}

if ($purgeData -and (Test-Path -LiteralPath $DataDirectory -PathType Container)) {
  Remove-Item -LiteralPath $DataDirectory -Recurse -Force
}

Write-Host 'Skill 管理器已卸载。'
