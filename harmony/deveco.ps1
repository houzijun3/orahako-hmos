[CmdletBinding()]
param(
  [ValidateSet('Open', 'Codex', 'Prepare', 'Build', 'Run')][string]$Action = 'Open',
  [string]$DevEcoStudio = 'E:/Program Files/Huawei/DevEco Studio',
  [string]$Device = '',
  [switch]$SkipValidation,
  [switch]$Resume
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$nativeRoot = Join-Path $PSScriptRoot 'app'
if ($nativeRoot -cnotmatch '^[\x20-\x7e]+$') { throw 'Use an ASCII repository path for DevEco development.' }
$previousLocation = Get-Location
try {
  Set-Location -LiteralPath $repoRoot
  if ($Action -eq 'Codex') {
    $codex = Get-Command codex -ErrorAction SilentlyContinue
    $codexPath = if ($codex) { $codex.Source } else {
      $package = Get-AppxPackage OpenAI.Codex | Select-Object -First 1
      if ($package) { Join-Path $package.InstallLocation 'app/resources/codex.exe' }
    }
    if (!$codexPath -or !(Test-Path -LiteralPath $codexPath)) { throw 'Codex CLI was not found. Install Codex CLI or the Codex desktop app first.' }
    if ($Resume) { & $codexPath --cd $repoRoot resume } else { & $codexPath --cd $repoRoot }
    return
  }
  $DevEcoStudio = (Resolve-Path -LiteralPath $DevEcoStudio).Path
  $env:DEVECO_SDK_HOME = Join-Path $DevEcoStudio 'sdk'
  $env:DEVECO_NODE_HOME = Join-Path $DevEcoStudio 'tools/node'
  $env:HVIGOR_USER_HOME = Join-Path (Split-Path -Qualifier $repoRoot) 'CodexBuild/orahako-hvigor'
  $profile = Join-Path $nativeRoot 'build-profile.json5'
  if (!(Test-Path -LiteralPath $profile)) {
    Copy-Item -LiteralPath (Join-Path $nativeRoot 'build-profile.template.json5') -Destination $profile
  }
  & node harmony/toolchain/link-hvigor.mjs $DevEcoStudio $nativeRoot
  if ($LASTEXITCODE -ne 0) { throw 'Hvigor setup failed.' }
  if ($Action -eq 'Open') {
    Start-Process -FilePath (Join-Path $DevEcoStudio 'bin/devecostudio64.exe') -ArgumentList ('"' + $nativeRoot + '"')
    return
  }
  if ($Action -eq 'Prepare') {
    $env:APP_DEPLOYMENT = 'harmony'
    $env:APP_BASE_PATH = ''
    $env:NEXT_TURBOPACK_EXPERIMENTAL_USE_SYSTEM_TLS_CERTS = '1'
    & node node_modules/next/dist/bin/next build
    if ($LASTEXITCODE -ne 0) { throw 'Web build failed.' }
    & node harmony/prepare-app.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Web resource preparation failed.' }
    return
  }
  & (Join-Path $PSScriptRoot 'build.ps1') -DevEcoStudio $DevEcoStudio -BuildDirectory $nativeRoot -SkipValidation:$SkipValidation
  if ($Action -eq 'Run') {
    & (Join-Path $PSScriptRoot 'sign.ps1') -DevEcoStudio $DevEcoStudio -Install -Device $Device
  }
} finally { Set-Location -LiteralPath $previousLocation }
