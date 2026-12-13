param(
  [string]$CrossPetInstallDir = "",
  [string]$CrossPetDataDir = "",
  [switch]$RemoveConfig,
  [switch]$RemovePiExtension,
  [string]$PiAgentDir = "",
  [switch]$SkipRestart
)

$ErrorActionPreference = "Stop"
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
$targets = @(
  @{ File = (Join-Path $webDir "index.html");    Pattern = '(?m)^\s*<script\s+src="https://crosspet\.data/relay-bridge/relay-quota\.js"></script>\r?\n?' },
  @{ File = (Join-Path $webDir "settings.html"); Pattern = '(?m)^\s*<script\s+src="https://crosspet\.data/relay-bridge/relay-settings\.js"></script>\r?\n?' }
)

foreach ($t in $targets) {
  if (Test-Path -LiteralPath $t.File) {
    $html = [System.IO.File]::ReadAllText($t.File, $utf8NoBom)
    $cleaned = [regex]::Replace($html, $t.Pattern, '')
    if ($cleaned -ne $html) {
      [System.IO.File]::WriteAllText($t.File, $cleaned, $utf8NoBom)
      Write-Output "UNPATCHED=$($t.File)"
    }
  }
}

$bridgeDir = Join-Path $CrossPetDataDir "relay-bridge"
if (Test-Path -LiteralPath $bridgeDir) {
  Remove-Item -LiteralPath $bridgeDir -Recurse -Force
  Write-Output "REMOVED_BRIDGE_DIR=$bridgeDir"
}

if ($RemoveConfig) {
  $cfgPath = Join-Path $CrossPetDataDir "relay-quota.config.json"
  if (Test-Path -LiteralPath $cfgPath) {
    Remove-Item -LiteralPath $cfgPath -Force
    Write-Output "REMOVED_CONFIG=$cfgPath"
  }
}

if ($RemovePiExtension) {
  if ([string]::IsNullOrWhiteSpace($PiAgentDir)) {
    $PiAgentDir = if (-not [string]::IsNullOrWhiteSpace($env:PI_CODING_AGENT_DIR)) { $env:PI_CODING_AGENT_DIR } else { Join-Path $env:USERPROFILE ".pi\agent" }
  }
  $extPath = Join-Path $PiAgentDir "extensions\crosspet-bridge.ts"
  if (Test-Path -LiteralPath $extPath) {
    Remove-Item -LiteralPath $extPath -Force
    Write-Output "REMOVED_PI_EXTENSION=$extPath"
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

Write-Output "UNINSTALL_DONE=OK"
