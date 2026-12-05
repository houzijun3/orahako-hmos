[CmdletBinding()]
param([string]$CacheRoot = $(if ($env:ORAHAKO_CACHE_ROOT) { $env:ORAHAKO_CACHE_ROOT } else { 'E:/CodexCache' }))

$ErrorActionPreference = 'Stop'
$cachePath = [IO.Path]::GetFullPath($CacheRoot)
if ($cachePath -notmatch '^[A-Za-z]:[\\/]' -or $cachePath -match '^[Cc]:') {
  throw 'Build caches must use an absolute non-C drive path.'
}
$repoPath = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if ([IO.Path]::GetFullPath($repoPath) -match '^[Cc]:') {
  throw 'Use a non-C drive workspace for build outputs.'
}
$directories = @('tmp', 'npm', 'npm-global', 'pnpm', 'pnpm-store', 'corepack', 'xdg-cache', 'xdg-data', 'gradle', 'hvigor', 'ohpm', 'playwright', 'java-home', 'android-user', 'android-emulators', 'android-avd', 'tools', 'deveco')
New-Item -ItemType Directory -Force -Path $cachePath | Out-Null
foreach ($directory in @($cachePath) + @($directories | ForEach-Object { Join-Path $cachePath $_ })) {
  New-Item -ItemType Directory -Force -Path $directory | Out-Null
  if ((Get-Item -LiteralPath $directory).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Cache directory must not be a filesystem link: $directory"
  }
}
$env:ORAHAKO_CACHE_ROOT = $cachePath
$env:TEMP = Join-Path $cachePath 'tmp'
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP
$env:npm_config_cache = Join-Path $cachePath 'npm'
$env:npm_config_prefix = Join-Path $cachePath 'npm-global'
$env:npm_config_store_dir = Join-Path $cachePath 'pnpm-store'
$env:PNPM_HOME = Join-Path $cachePath 'pnpm'
$env:COREPACK_HOME = Join-Path $cachePath 'corepack'
$env:XDG_CACHE_HOME = Join-Path $cachePath 'xdg-cache'
$env:XDG_DATA_HOME = Join-Path $cachePath 'xdg-data'
$env:GRADLE_USER_HOME = Join-Path $cachePath 'gradle'
$env:HVIGOR_USER_HOME = Join-Path $cachePath 'hvigor'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $cachePath 'playwright'
$env:ANDROID_USER_HOME = Join-Path $cachePath 'android-user'
$env:ANDROID_EMULATOR_HOME = Join-Path $cachePath 'android-emulators'
$env:ANDROID_AVD_HOME = Join-Path $cachePath 'android-avd'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:ASTRO_TELEMETRY_DISABLED = '1'
$env:DEVECOSTUDIO_PROPERTIES = Join-Path $cachePath 'deveco/idea.properties'
$ideProperties = 'idea.system.path=' + (Join-Path $cachePath 'deveco/system').Replace('\', '/') + "`n" +
  'idea.log.path=' + (Join-Path $cachePath 'deveco/log').Replace('\', '/') + "`n"
[IO.File]::WriteAllText($env:DEVECOSTUDIO_PROPERTIES, $ideProperties, [Text.UTF8Encoding]::new($false))
$javaTmp = '-Djava.io.tmpdir="' + $env:TEMP + '"'
$javaHome = '-Duser.home="' + (Join-Path $cachePath 'java-home') + '"'
if ($env:JAVA_TOOL_OPTIONS -notlike ('*' + $javaTmp + '*')) {
  $env:JAVA_TOOL_OPTIONS = ($env:JAVA_TOOL_OPTIONS + ' ' + $javaTmp + ' ' + $javaHome).Trim()
}
# OHPM reads the project configuration before the user configuration. Do not
# run `ohpm config set`, which would write the Windows user's configuration.
$ohpmConfig = Join-Path $repoPath 'harmony/app/.ohpmrc'
$ohpmText = if (Test-Path -LiteralPath $ohpmConfig) { [IO.File]::ReadAllText($ohpmConfig) } else { '' }
$cacheOption = 'cache=' + (Join-Path $cachePath 'ohpm').Replace('\', '/')
$ohpmText = if ($ohpmText -match '(?m)^cache\s*=') {
  [regex]::Replace($ohpmText, '(?m)^cache\s*=.*$', $cacheOption)
} else { $ohpmText.TrimEnd() + "`n" + $cacheOption + "`n" }
[IO.File]::WriteAllText($ohpmConfig, $ohpmText.TrimStart("`r", "`n"), [Text.UTF8Encoding]::new($false))
$nodeDirectory = Join-Path $cachePath 'tools/node-v26.14.0-win-x64'
if (Test-Path -LiteralPath (Join-Path $nodeDirectory 'node.exe')) {
  if (($env:PATH -split ';') -notcontains $nodeDirectory) { $env:PATH = $nodeDirectory + ';' + $env:PATH }
}
Write-Verbose "Build caches and temporary files: $cachePath"
