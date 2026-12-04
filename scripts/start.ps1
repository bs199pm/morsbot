param([string]$HostPath, [switch]$Check, [switch]$Join, [string]$BotPath = 'bot.mjs', [string]$DataRoot)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$localConfig = Join-Path $ProjectRoot '.morsbot\launch.json'
if (!$DataRoot -and (Test-Path -LiteralPath $localConfig)) {
    $DataRoot = (Get-Content -LiteralPath $localConfig -Raw | ConvertFrom-Json).accountDataRoot
}
if (!$DataRoot) { $DataRoot = '.morsbot' }
$aiProcess = $null
$botExitCode = 1
try {
    if (!$Check) {
        $aiProcess = & (Join-Path $PSScriptRoot 'start-morsreply-ai.ps1') -Background
    }
    if ($BotPath -ne 'bot.mjs') { throw 'The central worker loads the installed Morsbot modules.' }
    if ($HostPath) { $env:PULCHRA_V2_BINARY = (Resolve-Path -LiteralPath $HostPath).Path }
    & node (Join-Path $PSScriptRoot 'build.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Morsbot compilation failed.' }
    $env:MORSBOT_DATA_ROOT = [IO.Path]::GetFullPath($DataRoot)
    if ($Check) { & node (Join-Path $PSScriptRoot 'central-cli.mjs') --check }
    elseif ($Join) { & node (Join-Path $PSScriptRoot 'central-cli.mjs') --join }
    else { & node (Join-Path $PSScriptRoot 'central-cli.mjs') }
    $botExitCode = $LASTEXITCODE
} finally {
    if ($aiProcess -and !$aiProcess.HasExited) {
        Write-Host '[STOPPING] Stopping the local AI server...'
        $aiProcess.Kill()
        $aiProcess.WaitForExit()
    }
}
exit $botExitCode
