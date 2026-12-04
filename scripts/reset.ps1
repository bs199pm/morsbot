param([string]$DataRoot, [string]$HostPath)
$ErrorActionPreference = 'Stop'
$ProjectRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$localRoot = Join-Path $ProjectRoot '.morsbot'
$launchPath = Join-Path $localRoot 'launch.json'
if (!$DataRoot -and (Test-Path -LiteralPath $launchPath)) {
    $DataRoot = (Get-Content -LiteralPath $launchPath -Raw | ConvertFrom-Json).accountDataRoot
}
if (!$DataRoot) { $DataRoot = $localRoot }
if (![IO.Path]::IsPathRooted($DataRoot)) { $DataRoot = Join-Path $ProjectRoot $DataRoot }
$DataRoot = [IO.Path]::GetFullPath($DataRoot).TrimEnd('\', '/')

# Validate every target before changing anything. Only known bot state is removed.
$roots = @($localRoot, $DataRoot) | Select-Object -Unique
foreach ($root in $roots) {
    if ($ProjectRoot.Equals($root, [StringComparison]::OrdinalIgnoreCase) -or
        $ProjectRoot.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'The account data directory cannot be the project directory or one of its ancestors.'
    }
    $cursor = $root
    while ($cursor) {
        if (Test-Path -LiteralPath $cursor) {
            $item = Get-Item -LiteralPath $cursor -Force
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Reset refuses linked data paths: $cursor"
            }
        }
        $cursor = Split-Path -Parent $cursor
    }
}
$targets = foreach ($root in $roots) {
    foreach ($name in @('account.json', 'connection.json', 'native', 'modules')) {
        $target = [IO.Path]::GetFullPath((Join-Path $root $name))
        if (!$target.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid reset target.' }
        if (Test-Path -LiteralPath $target) {
            $items = @(Get-Item -LiteralPath $target -Force)
            if ($items[0].PSIsContainer) { $items += @(Get-ChildItem -LiteralPath $target -Recurse -Force) }
            if ($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }) {
                throw "Reset refuses linked state: $target"
            }
            $target
        }
    }
}
$envPath = Join-Path $ProjectRoot '.env'
$newEnv = $null
if (Test-Path -LiteralPath $envPath) {
    $envText = [IO.File]::ReadAllText($envPath)
    # Quoted invite lists can span multiple lines. Preserve all unrelated settings.
    $pattern = '(?m)^[\t ]*(?:export[\t ]+)?MORSBOT_INVITES?[\t ]*=[\t ]*(?:"[^"]*"|''[^'']*''|`[^`]*`|[^\r\n]*)[^\r\n]*(?:\r?\n|$)'
    $newEnv = [regex]::Replace($envText, $pattern, '')
}
foreach ($name in @('MORSBOT_INVITE', 'MORSBOT_INVITES')) {
    if ([Environment]::GetEnvironmentVariable($name)) {
        throw "Clear $name from your terminal environment before resetting (Remove-Item Env:$name)."
    }
}
# Morsbot's own host may rewrite state. Desktop uses a separate executable/data root.
if (!$HostPath) { $HostPath = Join-Path $ProjectRoot 'node_modules\@pulchra\standard-library\bin\pulchra-host.exe' }
if (![IO.Path]::IsPathRooted($HostPath)) { $HostPath = Join-Path $ProjectRoot $HostPath }
$HostPath = [IO.Path]::GetFullPath($HostPath)
foreach ($hostProcess in @(Get-Process -Name 'pulchra-host' -ErrorAction SilentlyContinue)) {
    if (!$hostProcess.Path) { throw "Cannot identify host process $($hostProcess.Id); reset stopped before changing data." }
    if ($HostPath.Equals($hostProcess.Path, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Stop Morsbot before resetting; its host process $($hostProcess.Id) is still running. Pulchra Desktop can remain open."
    }
}
if ($null -ne $newEnv) { [IO.File]::WriteAllText($envPath, $newEnv, [Text.UTF8Encoding]::new($false)) }
foreach ($target in $targets) { Remove-Item -LiteralPath $target -Recurse -Force }
Write-Host 'Reset complete: saved account, communities, module state and .env invites removed.'
Write-Host 'Run npm.cmd start and supply a new invite. The old bot remains listed in its former communities until removed there.'
