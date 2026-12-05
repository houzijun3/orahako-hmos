[CmdletBinding()]
param(
  [string]$InputHap = '',
  [string]$DevEcoStudio = 'E:/Program Files/Huawei/DevEco Studio',
  [string]$Device = '',
  [switch]$Install
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'toolchain/environment.ps1')
$root = Split-Path $PSScriptRoot -Parent
$configFile = Join-Path $PSScriptRoot 'signing/local.json'
if (!(Test-Path -LiteralPath $configFile)) { throw 'Local signing/local.json is missing. Configure your developer certificate and this bundle profile locally; see DEVECO.md.' }
$local = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
# Read the existing credential store only for this local signing process.
$config = Get-Content -LiteralPath $local.configurationFile -Raw | ConvertFrom-Json
if (!$InputHap) {
  $webVersion = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
  $hapVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'app/AppScope/app.json5') -Raw | ConvertFrom-Json).app.versionName
  $InputHap = Join-Path $PSScriptRoot "artifacts/orahako-$webVersion-harmony-$hapVersion-unsigned.hap"
}
$InputHap = (Resolve-Path -LiteralPath $InputHap).Path
if (!$InputHap.EndsWith('-unsigned.hap')) { throw 'Expected the unsigned build artifact.' }
$output = $InputHap.Substring(0, $InputHap.Length - '-unsigned.hap'.Length) + '-signed.hap'
$logs = Join-Path $PSScriptRoot 'test-results'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
# Do not echo arguments or credential configuration.
function Invoke-SigningTool([string]$Executable, [string[]]$Arguments, [string]$LogName) {
  Get-Command $Executable -ErrorAction Stop | Out-Null
  $previousErrorPreference = $ErrorActionPreference
  try {
    # Windows PowerShell 5.1 turns native stderr progress into ErrorRecords.
    $ErrorActionPreference = 'Continue'
    & $Executable @Arguments 2>&1 | ForEach-Object { $_.ToString() } | Set-Content -LiteralPath (Join-Path $logs $LogName)
    $result = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previousErrorPreference }
  if ($result -ne 0) { throw "Local signing tool failed; see test-results/$LogName." }
}
Invoke-SigningTool $local.signer @('sign-app', '-mode', 'localSign', '-keyAlias', $config.keyAlias, '-appCertFile', $config.certPath, '-profileFile', $local.profilePath, '-inFile', $InputHap, '-signAlg', 'SHA256withECDSA', '-keystoreFile', $config.keystoreFile, '-keystorePwd', $config.keystorePwd, '-keyPwd', $config.keystorePwd, '-outFile', $output, '-signCode', '1') 'signing.log'
if (!(Test-Path -LiteralPath $output)) { throw 'The signed HAP was not produced.' }
$java = Join-Path $DevEcoStudio 'jbr/bin/java.exe'
$tool = Join-Path $DevEcoStudio 'sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar'
Invoke-SigningTool $java @('-jar', $tool, 'verify-app', '-inFile', $output, '-outCertChain', (Join-Path $PSScriptRoot 'signing/verified-chain.cer'), '-outProfile', (Join-Path $PSScriptRoot 'signing/verified-profile.p7b')) 'signature-verification.log'
$previousLocation = Get-Location
try {
  Set-Location -LiteralPath $root
  & node harmony/inspect-hap.mjs $output
  if ($LASTEXITCODE -ne 0) { throw 'Signed HAP resource inspection failed.' }
} finally { Set-Location -LiteralPath $previousLocation }
$hash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
[ordered]@{ artifact = (Split-Path $output -Leaf); sha256 = $hash; bytes = (Get-Item -LiteralPath $output).Length; signature = 'verified'; bundleName = 'me.uwen.orahako' } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'artifacts/signed-artifact.json')
Write-Output "Verified signed HAP: $output"
if ($Install) {
  $hdc = Join-Path $DevEcoStudio 'sdk/default/openharmony/toolchains/hdc.exe'
  if ($Device) {
    & $hdc tconn $Device
    if ($LASTEXITCODE -ne 0) { throw 'Device connection failed.' }
  } else {
    $targets = @(& $hdc list targets | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -ne '[Empty]' })
    if ($targets.Count -ne 1) { throw 'Specify -Device with the desired debugging address.' }
    $Device = $targets[0]
  }
  & $hdc -t $Device install -r $output
  if ($LASTEXITCODE -ne 0) { throw 'HAP installation failed.' }
  & $hdc -t $Device shell aa start -a EntryAbility -b me.uwen.orahako
  if ($LASTEXITCODE -ne 0) { throw 'Application launch failed.' }
}
