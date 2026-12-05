[CmdletBinding()]
param(
  [string]$CommandLineTools = '',
  [string]$DevEcoStudio = '',
  [string]$BuildDirectory = '',
  [switch]$InstallDependencies,
  [switch]$SkipValidation
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'toolchain/environment.ps1')
$repoRoot = Split-Path $PSScriptRoot -Parent
$nativeSource = Join-Path $PSScriptRoot 'app'
if (!(Test-Path -LiteralPath (Join-Path $nativeSource 'build-profile.json5'))) {
  Copy-Item -LiteralPath (Join-Path $nativeSource 'build-profile.template.json5') -Destination (Join-Path $nativeSource 'build-profile.json5')
}
if (!$BuildDirectory) {
  $BuildDirectory = if ($nativeSource -cmatch '^[\x20-\x7e]+$') { $nativeSource } else { Join-Path (Split-Path -Qualifier $repoRoot) 'CodexBuild/orahako-harmony' }
}
if (!$CommandLineTools -and !$DevEcoStudio) { throw 'Supply -CommandLineTools or -DevEcoStudio.' }
$cliRoot = (Resolve-Path -LiteralPath $(if ($DevEcoStudio) { $DevEcoStudio } else { $CommandLineTools })).Path
$hvigorRoot = if ($DevEcoStudio) { Join-Path $cliRoot 'tools/hvigor' } else { Join-Path $cliRoot 'hvigor' }
$logRoot = Join-Path $PSScriptRoot 'test-results'
New-Item -ItemType Directory -Force $logRoot | Out-Null
$env:DEVECO_SDK_HOME = Join-Path $cliRoot 'sdk'
$env:DEVECO_NODE_HOME = Join-Path $cliRoot $(if ($DevEcoStudio) { 'tools/node' } else { 'tool/node' })
$env:APP_DEPLOYMENT = 'harmony'
$env:APP_BASE_PATH = ''
$env:NEXT_TURBOPACK_EXPERIMENTAL_USE_SYSTEM_TLS_CERTS = '1'
# This exception applies only to child processes of this build.
$env:GIT_CONFIG_COUNT = '1'
$env:GIT_CONFIG_KEY_0 = 'safe.directory'
$env:GIT_CONFIG_VALUE_0 = $repoRoot.Replace('\', '/')

function Invoke-Checked([string]$Executable, [string[]]$Arguments, [string]$Name) {
  Get-Command $Executable -ErrorAction Stop | Out-Null
  $previousErrorPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $Executable @Arguments 2>&1 | ForEach-Object { $_.ToString() } | Tee-Object -FilePath (Join-Path $logRoot ($Name + '.log'))
    $result = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousErrorPreference }
  if ($result -ne 0) { throw "$Name failed. See harmony/test-results/$Name.log" }
}

$previousLocation = Get-Location
try {
  Set-Location -LiteralPath $repoRoot
  if ((& node --version) -notmatch '^v26\.') { throw 'Use Node 26 from E:/CodexCache/tools for Web builds.' }
  if ([IO.Path]::GetFullPath($BuildDirectory) -match '^[Cc]:') { throw 'The build directory must not be on C:.' }
  if (!(Test-Path (Join-Path $hvigorRoot 'bin/hvigorw.js'))) { throw 'Supply a HarmonyOS command-line-tools or DevEco Studio directory.' }
  if ($InstallDependencies) {
    Invoke-Checked 'npm.cmd' @('install', '--prefix', 'harmony/.tools/web', '--ignore-scripts', '--no-audit', '--no-fund', 'pnpm@12.26.0') 'pnpm-install'
    Invoke-Checked 'node' @('harmony/.tools/web/node_modules/pnpm/bin/pnpm.mjs', 'install', '--frozen-lockfile', '--lockfile-dir', 'harmony/toolchain', '--store-dir', $env:npm_config_store_dir, '--ignore-scripts') 'web-install'
  }
  if (!$SkipValidation) {
    Invoke-Checked 'node' @('node_modules/next/dist/bin/next', 'typegen') 'next-typegen'
    Invoke-Checked 'node' @('node_modules/typescript/bin/tsc', '--noEmit') 'typecheck-app'
    Invoke-Checked 'node' @('node_modules/typescript/bin/tsc', '-p', 'tsconfig.base.json', '--noEmit') 'typecheck-packages'
    Invoke-Checked 'node' @('node_modules/eslint/bin/eslint.js') 'lint'
    Invoke-Checked 'node' @('scripts/verify-architecture.ts') 'architecture'
    Invoke-Checked 'node' @('node_modules/prettier/bin/prettier.cjs', '--check', '**/*.{ts,tsx}') 'format'
    Invoke-Checked 'node' @('node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=2', '--reporter=json', '--outputFile=harmony/test-results/tests.json') 'tests'
    Invoke-Checked 'node' @('--test', 'harmony/tests/bootstrap.test.mjs', 'harmony/tests/native-host.test.mjs') 'native-contracts'
  }
  Invoke-Checked 'node' @('node_modules/next/dist/bin/next', 'build') 'web-build'
  Invoke-Checked 'node' @('harmony/prepare-app.mjs') 'prepare-app'
  if ([IO.Path]::GetFullPath($BuildDirectory) -ne [IO.Path]::GetFullPath($nativeSource)) {
    Invoke-Checked 'node' @('harmony/toolchain/stage-app.mjs', $BuildDirectory) 'stage-app'
  }
  Invoke-Checked 'node' @('harmony/toolchain/link-hvigor.mjs', $cliRoot, $BuildDirectory) 'hvigor-link'
  Set-Location -LiteralPath $BuildDirectory
  Invoke-Checked (Join-Path $env:DEVECO_NODE_HOME 'node.exe') @((Join-Path $hvigorRoot 'bin/hvigorw.js'), '--mode', 'module', '-p', 'product=default', '-p', 'module=entry@default', '-p', 'buildMode=release', 'assembleHap', '--no-daemon') 'hap-build'
  Set-Location -LiteralPath $repoRoot
  $artifacts = Join-Path $PSScriptRoot 'artifacts'
  New-Item -ItemType Directory -Force $artifacts | Out-Null
  $webVersion = (Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json).version
  $hapVersion = (Get-Content -LiteralPath (Join-Path $nativeSource 'AppScope/app.json5') -Raw | ConvertFrom-Json).app.versionName
  $hap = Join-Path $artifacts "orahako-$webVersion-harmony-$hapVersion-unsigned.hap"
  Copy-Item -LiteralPath (Join-Path $BuildDirectory 'entry/build/default/outputs/default/entry-default-unsigned.hap') -Destination $hap
  Invoke-Checked 'node' @('harmony/inspect-hap.mjs', $hap) 'hap-inspection'
  Get-FileHash -Algorithm SHA256 -LiteralPath $hap
} finally { Set-Location -LiteralPath $previousLocation }
