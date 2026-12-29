import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {macUpdateMessage, verifyUpdate} from './update-signature.mjs';

const exec = promisify(execFile);
const releases = 'https://github.com/bs199pm/morsbot/releases/';
async function download(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(15 * 60 * 1000)});
  if (!response.ok || !response.body) throw Error('Update download failed: HTTP '+response.status);
  return response.body;
}
async function metadata(body) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > 16384) throw Error('Mac update feed exceeds size limit');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

function newer(candidate, installed) {
  const current = installed.split('.').map(BigInt);
  for (const [i, part] of candidate.split('.').map(BigInt).entries()) {
    if (part !== current[i]) return part > current[i];
  }
  return false;
}

// Sparkle reads only the local appcast and the exact bytes authenticated by ML-DSA.
async function install(app, file, info) {
  const helper = path.join(app,'Contents/Helpers/Morsbot Updater.app/Contents/MacOS/sparkle');
  const server = createServer((request, response) => {
    const base = 'http://127.0.0.1:'+server.address().port;
    if (request.url === '/feed.xml') {
      response.setHeader('Content-Type','application/rss+xml');
      response.end('<?xml version="1.0"?><rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><title>Morsbot</title><item><title>Morsbot '+info.version+'</title><sparkle:version>'+info.version+'</sparkle:version><sparkle:shortVersionString>'+info.version+'</sparkle:shortVersionString><enclosure url="'+base+'/update.zip" length="'+info.size+'" type="application/octet-stream" sparkle:edSignature="'+info.edSignature+'"/></item></channel></rss>');
    } else if (request.url === '/update.zip') {
      response.setHeader('Content-Length',info.size);
      pipeline(createReadStream(file),response).catch(() => response.destroy());
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    await exec(helper,[app,'--allow-major-upgrades','--user-agent-name','Morsbot','--check-immediately',
      '--feed-url','http://127.0.0.1:'+server.address().port+'/feed.xml']);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

export function startMacUpdates({version, executable, isBusy, onError, onInstall, get=download}) {
  const app = path.resolve(path.dirname(executable),'../..');
  let checking=false, stopped=false, installing=false;
  async function check() {
    if (checking || stopped || isBusy()) return;
    checking=true;
    let directory;
    try {
      const info=await metadata(await get(releases+'latest/download/morsbot-mac.json'));
      await verifyUpdate(macUpdateMessage(info),info.signature);
      if (!newer(info.version,version) || stopped || isBusy()) return;
      directory=await mkdtemp(path.join(tmpdir(),'morsbot-update-'));
      const file=path.join(directory,'update.zip');
      const hash=createHash('sha512');
      let size=0;
      const measure=new Transform({transform(chunk,encoding,callback) {
        size+=chunk.length;
        if (size>info.size) return callback(Error('Mac archive exceeds signed size'));
        hash.update(chunk);
        callback(null,chunk);
      }});
      const url=releases+'download/v'+info.version+'/Morsbot-'+info.version+'-macOS-arm64.zip';
      await pipeline(await get(url),measure,createWriteStream(file,{flags:'wx',mode:0o600}));
      if (size!==info.size || hash.digest('base64')!==info.sha512) throw Error('Mac archive differs from signed release');
      if (stopped || isBusy()) return;
      installing=true;
      onInstall?.(info.version);
      await install(app,file,info);
    } catch(error) {onError(error);}
    finally {
      if (directory) await rm(directory,{recursive:true,force:true});
      installing=false;
      checking=false;
    }
  }
  const timer=setInterval(()=>void check(),15*60*1000);timer.unref();
  void check();
  return {get installing(){return installing;},stop(){stopped=true;clearInterval(timer);}};
}
