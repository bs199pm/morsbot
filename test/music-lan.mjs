import {execFile,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {promisify} from 'node:util';
import {once} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const exec=promisify(execFile);
export const sshArgs=['-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','BatchMode=yes','-o','ConnectTimeout=6'];
export const target=process.env.PULCHRA_LAN_TARGET;
export async function ssh(script,timeout=30000){
  const encoded=Buffer.from("$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';"+script,'utf16le').toString('base64');
  return (await exec('ssh.exe',[...sshArgs,target,'powershell','-NoProfile','-EncodedCommand',encoded],{windowsHide:true,timeout})).stdout.trim();
}

// Only disposable setup and public test checkpoints cross SSH. The listener
// creates its own credentials in its normal interactive credential store.
export async function stageListener(t) {
  if (!target) throw Error('Set PULCHRA_LAN_TARGET to an SSH target configured in your OpenSSH config.');
  const name='pulchra-music-'+randomBytes(16).toString('hex');
  const local=await mkdtemp(path.join(tmpdir(),'pulchra-music-stage-'));
  const localRoot=path.resolve(local);
  t.after(async()=>{if(path.dirname(localRoot)!==path.resolve(tmpdir())||!path.basename(localRoot).startsWith('pulchra-music-stage-'))throw Error('Invalid local test directory');await rm(localRoot,{recursive:true,force:true});});
  const rootExpr="(Join-Path $env:LOCALAPPDATA '"+name+"')";
  const remote=await ssh("$p="+rootExpr+";if(Test-Path -LiteralPath $p){throw 'Directory collision'};New-Item -ItemType Directory -Path $p|Out-Null;$p");
  if(!/^[A-Z]:\\Users\\[^\\]+\\AppData\\Local\\pulchra-music-[0-9a-f]{32}$/i.test(remote))throw Error('Unexpected laptop test directory');
  let started=false;
  const checkpoint=async(file)=>{
    const result=await ssh("$p="+rootExpr+";if(Test-Path (Join-Path $p 'failure.json')){Get-Content -Raw (Join-Path $p 'failure.json')}elseif(Test-Path (Join-Path $p '"+file+"')){Get-Content -Raw (Join-Path $p '"+file+"')}");
    if(!result)return;
    const row=JSON.parse(result.replace(/^\uFEFF/,''));
    if(row?.stage)throw Error('Laptop '+row.stage+': '+row.message);
    return row;
  };
  t.after(async()=>{
    const clean="$p="+rootExpr+";$base=[IO.Path]::GetFullPath($env:LOCALAPPDATA);$actual=(Resolve-Path -LiteralPath $p).Path;if([IO.Path]::GetDirectoryName($actual) -ne $base -or [IO.Path]::GetFileName($actual) -ne '"+name+"' -or ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe test path'};";
    await ssh(clean+"Set-Content (Join-Path $p 'stop') 1;"+(started?"for($i=0;$i -lt 60;$i++){if((Get-ScheduledTask -TaskName '"+name+"').State -ne 'Running'){break};Start-Sleep -Milliseconds 500};if((Get-ScheduledTask -TaskName '"+name+"').State -eq 'Running'){throw 'Listener still running'};Unregister-ScheduledTask -TaskName '"+name+"' -Confirm:$false;":"")+"Remove-Item -LiteralPath $actual -Recurse -Force",45000);
  });
  const copy=async(from,to)=>exec('scp.exe',[...sshArgs,from,target+':'+remote.replaceAll('\\','/')+'/'+to],{windowsHide:true,timeout:60000});
  const project=fileURLToPath(new URL('../',import.meta.url));
  await exec('tar.exe',['-czf',path.join(local,'packages.tgz'),'-C',project,'node_modules/@pulchra/standard-library','node_modules/playwright-core'],{windowsHide:true,timeout:60000});
  await copy(path.join(local,'packages.tgz'),'packages.tgz');
  await copy(process.env.PULCHRA_V2_BINARY,'host.exe');
  await copy(fileURLToPath(new URL('./music-lan-listener.mjs',import.meta.url)),'listener.mjs');
  const put=async(file,data)=>{const src=path.join(local,file);await writeFile(src,JSON.stringify(data));await copy(src,file+'.new');await ssh("$p="+rootExpr+";Rename-Item -LiteralPath (Join-Path $p '"+file+".new') -NewName '"+file+"'");};
  return {put,checkpoint,
    async start(input,ca){
      await copy(ca,'ca.pem');await put('input.json',input);
      await ssh("$p="+rootExpr+";Set-Location -LiteralPath $p;tar.exe -xzf packages.tgz;if($LASTEXITCODE -ne 0){throw 'Package extraction failed'};$n=(Get-Command node.exe).Source;$a=New-ScheduledTaskAction -Execute $n -Argument 'listener.mjs' -WorkingDirectory $p;$u=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited;$settings=New-ScheduledTaskSettingsSet -Hidden -ExecutionTimeLimit (New-TimeSpan -Minutes 5);Register-ScheduledTask -TaskName '"+name+"' -Action $a -Principal $u -Settings $settings|Out-Null;Start-ScheduledTask -TaskName '"+name+"'");
      started=true;
    }};
}
export const lan={
  address:process.env.PULCHRA_LAN_ADDRESS,
  async listen(dir,upstream){
    if (!this.address || !process.env.PULCHRA_LAN_REMOTE_ADDRESS) throw Error('Set PULCHRA_LAN_ADDRESS and PULCHRA_LAN_REMOTE_ADDRESS');
    const ssl=(...args)=>exec('C:/Program Files/Git/usr/bin/openssl.exe',args,{cwd:dir,windowsHide:true});
    await ssl('req','-x509','-newkey','rsa:2048','-nodes','-keyout','ca.key','-out','ca.pem','-days','1','-subj','/CN=Music LAN test CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign');
    await ssl('req','-new','-newkey','rsa:2048','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN=Music LAN endpoint');
    await writeFile(path.join(dir,'extensions'),'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:'+this.address+'\n');
    await ssl('x509','-req','-in','server.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial','-out','server.pem','-days','1','-extfile','extensions');
    const child=spawn('python.exe',[fileURLToPath(new URL('./music-lan-proxy.py',import.meta.url)),new URL(upstream).port,this.address],{cwd:dir,windowsHide:true,stdio:['pipe','pipe','inherit']});
    const exit=once(child,'exit'),lines=createInterface({input:child.stdout});
    async function close(){child.stdin.end();await exit;}
    try{
      const [text]=await Promise.race([once(lines,'line',{signal:AbortSignal.timeout(10000)}),exit.then(()=>{throw Error('TLS proxy exited before listening');})]);
      const port=Number(text);if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Invalid TLS port');
      return {close,port,pid:child.pid,origin:'https://'+this.address+':'+port,ca:path.join(dir,'ca.pem')};
    }catch(error){await close();throw error;}finally{lines.close();}
  },
  async ready(entry,media,serverPid){
    const port=entry.port,udp=Number(media.bind.split(':')[1]);
    const helper=fileURLToPath(new URL('./music-lan-firewall.ps1',import.meta.url));
    const argumentsList='-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+helper+'" -ApiPort '+port+' -MediaPort '+udp+' -RunnerPid '+entry.pid+' -ServerPid '+serverPid+' -Lease '+randomBytes(16).toString('hex');
    await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command', "$p=Start-Process -PassThru -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList '"+argumentsList.replaceAll("'","''")+"';if($p.WaitForExit(2500)){throw ('Firewall helper exited: '+$p.ExitCode)}"],{windowsHide:true,timeout:120000});
    for(let i=0;i<12;i++){
      const reached=await ssh("$c=[Net.Sockets.TcpClient]::new();try{if($c.ConnectAsync('"+this.address+"',"+port+").Wait(1500) -and $c.Connected){'ready'}}finally{$c.Dispose()}");
      if(reached==='ready')return;
      await delay(500);
    }
    throw Error('Laptop could not reach the scoped HTTPS listener after the firewall request.');
  }
};
