param([Parameter(Mandatory=$true)][string]$Runtime, [Parameter(Mandatory=$true)][string]$DataRoot)
$ErrorActionPreference = 'Stop'
$env:ELECTRON_RUN_AS_NODE = '1'
$arguments = @('"' + (Join-Path $PSScriptRoot 'vault-credentials.mjs') + '"', '"' + $DataRoot + '"')
$worker = Start-Process -FilePath $Runtime -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
exit $worker.ExitCode
