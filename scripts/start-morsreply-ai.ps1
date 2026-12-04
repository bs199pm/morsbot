param([string]$LlamaDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'AI'), [switch]$Background)
$ErrorActionPreference = 'Stop'
$server = Join-Path $LlamaDirectory 'llama-server.exe'
$model = Join-Path $LlamaDirectory 'models/Eximius_Persona_5B.Q5_K_M.gguf'
if (!(Test-Path -LiteralPath $server) -or !(Test-Path -LiteralPath $model)) {
  throw "Expected llama-server.exe and models/Eximius_Persona_5B.Q5_K_M.gguf in $LlamaDirectory"
}
# One slot limits GPU memory use with the 8,192-token context.
$serverArguments = @('--model', $model, '--alias', 'morsreply', '--device', 'SYCL0', '--n-gpu-layers', '99', '--ctx-size', '8192', '--no-context-shift', '--parallel', '1', '--host', '127.0.0.1', '--port', '8080')
if (!$Background) {
  & $server @serverArguments
  exit $LASTEXITCODE
}

if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) {
  throw 'Port 8080 is already in use. Stop the separately running AI server before using npm start.'
}
$logDirectory = Join-Path ([System.IO.Path]::GetTempPath()) 'morsbot'
$null = New-Item -ItemType Directory -Path $logDirectory -Force
$errorLog = Join-Path $logDirectory 'morsreply-ai.stderr.log'
Write-Host '[AI] Starting Eximius Persona 5B on the Intel GPU...'
# Start-Process joins arguments into a command line; preserve paths containing spaces.
$aiProcess = Start-Process -FilePath $server -ArgumentList ($serverArguments | ForEach-Object { '"' + $_ + '"' }) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDirectory 'morsreply-ai.stdout.log') -RedirectStandardError $errorLog
$ready = $false
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(120)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($aiProcess.HasExited) { throw "AI server exited before it was ready. See $errorLog" }
    try {
      $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8080/health' -TimeoutSec 2
      $ready = $health.status -eq 'ok' -and !$aiProcess.HasExited
    } catch { $ready = $false }
    if ($ready) {
      Write-Host '[AI] Eximius Persona 5B is ready. The model server will stop with Morsbot.'
      return $aiProcess
    }
    Start-Sleep -Milliseconds 250
  }
  throw "AI server did not become ready within 120 seconds. See $errorLog"
} finally {
  # Includes Ctrl+C while the model is still loading, before ownership returns
  # to start.ps1. That launcher owns cleanup after readiness.
  if (!$ready -and !$aiProcess.HasExited) {
    $aiProcess.Kill()
    $aiProcess.WaitForExit()
  }
}
