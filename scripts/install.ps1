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

$pluginDir = Join-Path $CrossPetDataDir "relay-quota"
$daemonDst = Join-Path $pluginDir "daemon"
New-Item -ItemType Directory -Force -Path $pluginDir, $daemonDst | Out-Null

Copy-Item -LiteralPath (Join-Path $repoRoot "crosspet-web\relay-quota.js") (Join-Path $pluginDir "relay-quota.js") -Force
Copy-Item -LiteralPath (Join-Path $repoRoot "crosspet-web\relay-settings.js") (Join-Path $pluginDir "relay-settings.js") -Force
Copy-Item -LiteralPath (Join-Path $repoRoot "daemon\adapters.mjs") (Join-Path $daemonDst "adapters.mjs") -Force
Copy-Item -LiteralPath (Join-Path $repoRoot "daemon\relay-quota-daemon.mjs") (Join-Path $daemonDst "relay-quota-daemon.mjs") -Force

$cfgPath = Join-Path $CrossPetDataDir "relay-quota.config.json"
if (-not (Test-Path -LiteralPath $cfgPath)) {
  Copy-Item -LiteralPath (Join-Path $repoRoot "config\relay-quota.config.example.json") $cfgPath -Force
  Write-Output "CREATED_CONFIG=$cfgPath"
} else {
  Write-Output "KEPT_EXISTING_CONFIG=$cfgPath"
}

$patches = @(
  @{ File = $indexHtml;    Mark = 'relay-quota/relay-quota\.js';    Tag = '<script src="https://crosspet.data/relay-quota/relay-quota.js"></script>' },
  @{ File = $settingsHtml; Mark = 'relay-quota/relay-settings\.js'; Tag = '<script src="https://crosspet.data/relay-quota/relay-settings.js"></script>' }
)

foreach ($p in $patches) {
  $html = [System.IO.File]::ReadAllText($p.File, $utf8NoBom)
  if ($html -notmatch $p.Mark) {
    $patched = $html -replace '</body>', "$($p.Tag)`r`n</body>"
    [System.IO.File]::WriteAllText($p.File, $patched, $utf8NoBom)
    Write-Output "PATCHED=$($p.File)"
  } else {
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
