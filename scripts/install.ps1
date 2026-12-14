param(
  [string]$CrossPetInstallDir = "",
  [string]$CrossPetDataDir = "",
  [switch]$SkipRestart
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if ([string]::IsNullOrWhiteSpace($CrossPetDataDir)) {
  $CrossPetDataDir = Join-Path $env:LOCALAPPDATA "CrossPet"
}
if ([string]::IsNullOrWhiteSpace($CrossPetInstallDir)) {
  $hintFile = Join-Path $CrossPetDataDir "windows-install-path.txt"
  if (Test-Path -LiteralPath $hintFile) {
    $exeHint = (Get-Content -LiteralPath $hintFile -Raw -Encoding UTF8).Trim()
    if ($exeHint -and (Test-Path -LiteralPath $exeHint)) {
      $CrossPetInstallDir = Split-Path -Parent $exeHint
    }
  }
  if ([string]::IsNullOrWhiteSpace($CrossPetInstallDir)) {
    $CrossPetInstallDir = Join-Path $env:LOCALAPPDATA "Programs\CrossPet"
  }
}

$webDir = Join-Path $CrossPetInstallDir "web"
$indexHtml = Join-Path $webDir "index.html"
$settingsHtml = Join-Path $webDir "settings.html"

if (-not (Test-Path -LiteralPath $indexHtml) -or -not (Test-Path -LiteralPath $settingsHtml)) {
  throw "CrossPet web files not found under: $webDir (use -CrossPetInstallDir to specify)"
}

# 1. Persistent daemon files under %LOCALAPPDATA%\CrossPet\custom-quota\daemon
$pluginDataDir = Join-Path $CrossPetDataDir "custom-quota"
$daemonDst = Join-Path $pluginDataDir "daemon"
New-Item -ItemType Directory -Force -Path $pluginDataDir, $daemonDst | Out-Null

Copy-Item -LiteralPath (Join-Path $repoRoot "daemon\adapters.mjs") (Join-Path $daemonDst "adapters.mjs") -Force
Copy-Item -LiteralPath (Join-Path $repoRoot "daemon\custom-quota-daemon.mjs") (Join-Path $daemonDst "custom-quota-daemon.mjs") -Force

# 2. Same-origin web plugin files under <CrossPetInstallDir>\web\custom-quota\ (https://crosspet.app/)
$webPluginDir = Join-Path $webDir "custom-quota"
New-Item -ItemType Directory -Force -Path $webPluginDir | Out-Null
Copy-Item -LiteralPath (Join-Path $repoRoot "crosspet-web\custom-quota.js") (Join-Path $webPluginDir "custom-quota.js") -Force
Copy-Item -LiteralPath (Join-Path $repoRoot "crosspet-web\custom-quota-settings.js") (Join-Path $webPluginDir "custom-quota-settings.js") -Force

# Mirror existing state/custom-quota.json if present so UI displays immediately
$existingState = Join-Path $CrossPetDataDir "state\custom-quota.json"
if (Test-Path -LiteralPath $existingState) {
  Copy-Item -LiteralPath $existingState (Join-Path $webPluginDir "state.json") -Force
}

$cfgPath = Join-Path $CrossPetDataDir "custom-quota.config.json"
if (-not (Test-Path -LiteralPath $cfgPath)) {
  Copy-Item -LiteralPath (Join-Path $repoRoot "config\custom-quota.config.example.json") $cfgPath -Force
  Write-Output "CREATED_CONFIG=$cfgPath"
} else {
  Write-Output "KEPT_EXISTING_CONFIG=$cfgPath"
}

$patches = @(
  @{
    File = $indexHtml
    CleanOld = '(?m)^\s*<script\s+src="https://crosspet\.data/(custom-quota|relay-quota|relay-bridge)/[^"]+\.js"></script>\r?\n?'
    Mark = 'src="custom-quota/custom-quota\.js"'
    Tag = '<script src="custom-quota/custom-quota.js"></script>'
  },
  @{
    File = $settingsHtml
    CleanOld = '(?m)^\s*<script\s+src="https://crosspet\.data/(custom-quota|relay-quota|relay-bridge)/[^"]+\.js"></script>\r?\n?'
    Mark = 'src="custom-quota/custom-quota-settings\.js"'
    Tag = '<script src="custom-quota/custom-quota-settings.js"></script>'
  }
)

foreach ($p in $patches) {
  $html = [System.IO.File]::ReadAllText($p.File, $utf8NoBom)
  $html = [regex]::Replace($html, $p.CleanOld, '')
  if ($html -notmatch $p.Mark) {
    $patched = $html -replace '</body>', "$($p.Tag)`r`n</body>"
    [System.IO.File]::WriteAllText($p.File, $patched, $utf8NoBom)
    Write-Output "PATCHED=$($p.File)"
  } else {
    [System.IO.File]::WriteAllText($p.File, $html, $utf8NoBom)
    Write-Output "ALREADY_PATCHED=$($p.File)"
  }
}

if (-not $SkipRestart) {
  $cpExe = Join-Path $CrossPetInstallDir "CrossPet.exe"
  if (Test-Path -LiteralPath $cpExe) {
    $running = @(Get-Process -Name "CrossPet" -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $cpExe })
    if ($running.Count -gt 0) {
      $running | Stop-Process -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 2
      Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$cpExe`"" } | Out-Null
      Write-Output "RESTARTED_CROSSPET=OK"
    }
  }
}

Write-Output "INSTALL_DONE=OK"
