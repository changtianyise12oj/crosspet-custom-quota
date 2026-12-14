param(
  [string]$CrossPetInstallDir = "",
  [string]$CrossPetDataDir = "",
  [switch]$RemoveConfig,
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
  @{ File = (Join-Path $webDir "index.html");    Pattern = '(?m)^\s*<script\s+src="(https://crosspet\.data/)?custom-quota/custom-quota\.js"></script>\r?\n?' },
  @{ File = (Join-Path $webDir "settings.html"); Pattern = '(?m)^\s*<script\s+src="(https://crosspet\.data/)?custom-quota/custom-quota-settings\.js"></script>\r?\n?' }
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

foreach ($dir in @((Join-Path $webDir "custom-quota"), (Join-Path $CrossPetDataDir "custom-quota"))) {
  if (Test-Path -LiteralPath $dir) {
    Remove-Item -LiteralPath $dir -Recurse -Force
    Write-Output "REMOVED_DIR=$dir"
  }
}

if ($RemoveConfig) {
  $cfgPath = Join-Path $CrossPetDataDir "custom-quota.config.json"
  if (Test-Path -LiteralPath $cfgPath) {
    Remove-Item -LiteralPath $cfgPath -Force
    Write-Output "REMOVED_CONFIG=$cfgPath"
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
