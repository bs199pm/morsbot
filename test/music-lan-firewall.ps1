param([int]$ApiPort,[int]$MediaPort,[int]$RunnerPid,[int]$ServerPid,[string]$Lease)
$ErrorActionPreference='Stop'
if ($Lease -notmatch '^[0-9a-f]{32}$' -or $ApiPort -notin (1024..65535) -or $MediaPort -notin (1024..65535)) {throw 'Invalid music test lease'}
$address=$env:PULCHRA_LAN_ADDRESS
$remoteAddress=$env:PULCHRA_LAN_REMOTE_ADDRESS
if (!$address -or !$remoteAddress) {throw 'Set PULCHRA_LAN_ADDRESS and PULCHRA_LAN_REMOTE_ADDRESS'}
$group='Pulchra-Music-Test-'+$Lease
$runner=Get-Process -Id $RunnerPid
$server=Get-Process -Id $ServerPid
if($runner.ProcessName -ne 'python' -or $server.ProcessName -ne 'pulchra-server'){throw 'Unexpected test process'}
if(!(Get-NetTCPConnection -State Listen -LocalAddress $address -LocalPort $ApiPort -OwningProcess $RunnerPid)){throw 'Missing HTTPS test listener'}
if(!(Get-NetUDPEndpoint -LocalAddress $address -LocalPort $MediaPort -OwningProcess $ServerPid)){throw 'Missing media test listener'}
if(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue){throw 'Existing test lease'}
$common=@{Group=$group;Direction='Inbound';Action='Allow';RemoteAddress=$remoteAddress;LocalAddress=$address;InterfaceAlias='Ethernet'}
try {
  New-NetFirewallRule @common -DisplayName "$group HTTPS" -Protocol TCP -LocalPort $ApiPort -Program $runner.Path | Out-Null
  New-NetFirewallRule @common -DisplayName "$group media" -Protocol UDP -LocalPort $MediaPort -Program $server.Path | Out-Null
  $deadline=[datetime]::UtcNow.AddMinutes(5)
  while([datetime]::UtcNow -lt $deadline -and !$runner.HasExited -and !$server.HasExited){Start-Sleep -Milliseconds 500}
} finally {Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule}
