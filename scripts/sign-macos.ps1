param([switch]$CopyBackupPassphrase,[string]$Version,[string]$Zip,[string]$Feed)
$ErrorActionPreference = 'Stop'
$directory = if($env:MORSBOT_SIGNING_DIRECTORY){$env:MORSBOT_SIGNING_DIRECTORY}else{Join-Path $env:LOCALAPPDATA 'MorsbotRelease'}
$cache = Join-Path $directory 'local-passphrase.dpapi'
if(!$env:MORSBOT_UPDATE_PASSPHRASE){
    $secure = Get-Content -LiteralPath $cache -Raw | ForEach-Object {ConvertTo-SecureString $_.Trim()}
    $env:MORSBOT_UPDATE_PASSPHRASE = [Net.NetworkCredential]::new('',$secure).Password
}
if($CopyBackupPassphrase){Set-Clipboard -Value $env:MORSBOT_UPDATE_PASSPHRASE; return}
$script = Join-Path $PSScriptRoot 'sign-macos.mjs'
node $script $Version $Zip $Feed
exit $LASTEXITCODE
