$ErrorActionPreference = 'Stop'

$Label = 'CodexSkillManager'
$ScriptDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepositoryRoot = Split-Path -Parent $ScriptDirectory
$ServerEntry = Join-Path $RepositoryRoot 'dist/server/index.js'
$Port = $env:SKILL_MANAGER_PORT
if ([string]::IsNullOrEmpty($Port)) { $Port = '43127' }
$StartupDirectory = [Environment]::GetFolderPath('Startup')
$LauncherPath = Join-Path $StartupDirectory "$Label.cmd"
$DataDirectory = if ($env:APPDATA) {
  Join-Path $env:APPDATA 'Codex Skill Manager'
} else {
  Join-Path $env:USERPROFILE 'AppData\Roaming\Codex Skill Manager'
}
$StdoutPath = Join-Path $DataDirectory 'service.out.log'
$StderrPath = Join-Path $DataDirectory 'service.err.log'
$HealthUrl = "http://127.0.0.1:$Port/api/health"

function Fail([string]$Message) {
  Write-Error "安装失败：$Message"
  exit 1
}

if ($env:OS -ne 'Windows_NT') { Fail '此脚本仅支持 Windows。' }

$NodePath = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NodePath) { Fail '缺少 Node.js，请先安装 22.12 或更高版本。' }

$version = (& node --version).TrimStart('v')
$parts = $version.Split('.')
if ($parts.Count -lt 2) { Fail "无法识别 Node.js 版本：$version" }
$major = [int]$parts[0]
$minor = [int]$parts[1]
if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 12)) {
  Fail "需要 Node.js 22.12 或更高版本，当前为 $version。"
}

if (-not (Test-Path -LiteralPath $ServerEntry)) { Fail "构建产物不存在：$ServerEntry" }
if (-not (Test-Path -LiteralPath $StartupDirectory -PathType Container)) {
  Fail "启动文件夹不存在：$StartupDirectory"
}
if (-not (Test-Path -LiteralPath $DataDirectory -PathType Container)) {
  New-Item -ItemType Directory -Path $DataDirectory -Force | Out-Null
}

if (Test-Path -LiteralPath $LauncherPath) {
  $existing = Get-Content -LiteralPath $LauncherPath -Raw
  if ($existing -notlike "*$ServerEntry*") {
    Fail "启动项不属于当前项目，拒绝覆盖：$LauncherPath"
  }
}

$launcher = @(
  '@echo off',
  "`"`"$NodePath`"`" `"$ServerEntry`" >> `"$StdoutPath`" 2>> `"$StderrPath`""
) -join "`r`n"
Set-Content -LiteralPath $LauncherPath -Value $launcher -Encoding ASCII

$running = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*$ServerEntry*" }
if (-not $running) {
  Start-Process -FilePath $NodePath -ArgumentList "`"$ServerEntry`"" -WindowStyle Hidden `
    -RedirectStandardOutput $StdoutPath -RedirectStandardError $StderrPath | Out-Null
}

$healthy = $false
for ($attempt = 1; $attempt -le 50; $attempt++) {
  try {
    $response = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 1
    if ($response.status -eq 'ok' -and $response.service -eq 'codex-skill-manager') {
      $healthy = $true
      break
    }
  } catch { }
  Start-Sleep -Milliseconds 200
}
if (-not $healthy) { Fail '服务未返回预期的健康标识。' }

Write-Host "Skill 管理器已安装：http://127.0.0.1:$Port/"
