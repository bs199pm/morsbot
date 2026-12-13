import {EventEmitter, once} from 'node:events';
import {readFile, writeFile, open, mkdir, rename} from 'node:fs/promises';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import path from 'node:path';
const exec = promisify(execFile);

export class LocalAI extends EventEmitter {
  constructor(directory, config) {super(); this.directory = directory; this.config = config; this.status = 'Unavailable'; this.child = null;}
  state() {return {status:this.status, running:!!this.child, starting:!!this.starting, device:this.device ?? null, modelPath:this.modelPath ?? null, switching:!!this.switching};}
  update() {this.emit('state', this.state());}
  get selectionFile() {return path.join(this.config,'morsreply/local-model.json');}
  get settingsFile() {return path.join(this.config,'morsreply/ai.json');}
  async readPrompt() {
    const settings = JSON.parse(await readFile(this.settingsFile, 'utf8'));
    return {systemPrompt:settings.systemPrompt};
  }
  async savePrompt(systemPrompt) {
    if(typeof systemPrompt !== 'string' || !systemPrompt.trim()) throw new Error('System prompt cannot be blank.');
    if(this.starting || this.switching) throw new Error('Wait for the AI model to finish loading.');
    const settings = JSON.parse(await readFile(this.settingsFile, 'utf8'));
    settings.systemPrompt = systemPrompt;
    await writeFile(this.settingsFile+'.tmp', JSON.stringify(settings, null, 2));
    await rename(this.settingsFile+'.tmp', this.settingsFile);
    return {systemPrompt};
  }
  async init() {
    this.modelPath=undefined;
    try {this.modelPath = JSON.parse(await readFile(this.selectionFile,'utf8')).modelPath;}
    catch(error) {if(error.code !== 'ENOENT') throw error;}
    this.status = this.modelPath ? 'Ready' : 'Choose a GGUF model';
  }
  async validateModel(file) {
    if(typeof file !== 'string' || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.gguf') throw new Error('Choose a local .gguf model file.');
    let handle;
    try {
      handle=await open(file,'r');
      if(!(await handle.stat()).isFile()) throw new Error('Choose a GGUF file, not a folder.');
      const header=Buffer.alloc(24), {bytesRead}=await handle.read(header,0,24,0);
      if(bytesRead !== 24 || header.toString('ascii',0,4) !== 'GGUF' || ![2,3].includes(header.readUInt32LE(4))) throw new Error('The selected file is not a supported GGUF model.');
    } catch(error) {
      if(error.code === 'ENOENT') throw new Error('The selected GGUF model is missing. Choose it again in Module settings → Morsreply.');
      throw error;
    } finally {await handle?.close();}
  }
  async selectModel(file) {
    if(this.starting || this.switching) throw new Error('Wait for the AI model to finish loading.');
    this.switching=true; this.update();
    const previous=this.modelPath, running=!!this.child;
    let changed=false;
    try {
      await this.validateModel(file);
      if(file === previous) return;
      if(running) await this.stop();
      this.modelPath=file; changed=true;
      if(running) await this.start();
      await mkdir(path.dirname(this.selectionFile),{recursive:true});
      await writeFile(this.selectionFile+'.tmp',JSON.stringify({modelPath:file}));
      await rename(this.selectionFile+'.tmp',this.selectionFile);
    } catch(error) {
      if(changed) {
        await this.stop();this.modelPath=previous;
        if(running) {
          try {await this.start();}
          catch(restoreError) {throw new Error(`${error.message} Previous model could not restart: ${restoreError.message}`);}
        }
      }
      throw error;
    } finally {
      this.switching=false;
      if(!this.child) this.status=this.modelPath ? 'Ready' : 'Choose a GGUF model';
      this.update();
    }
  }
  async start() {
    if(this.child && this.status === 'Running') return;
    if(this.starting) throw new Error('AI is already starting.');
    this.starting = true; this.stopRequested = false; this.status = 'Starting'; this.update();
    try {
    await this.validateModel(this.modelPath);
    const installed = JSON.parse(await readFile(path.join(this.directory, 'installed.json'), 'utf8'));
    const binary = path.resolve(this.directory, 'runtime', installed.executable);
    if(!binary.startsWith(path.resolve(this.directory, 'runtime') + path.sep)) throw new Error('Invalid AI executable path.');
    const {stdout} = await exec(binary, ['--list-devices'], {windowsHide:true,timeout:30000});
    const devices = [...stdout.matchAll(/^\s*((?:Vulkan|MTL|Metal)\d+): (.+)$/gm)];
    if(!devices.length) throw new Error('AI requires a supported GPU and an up-to-date graphics driver.');
    // Prefer the GPU with the most reported free memory; no CPU fallback.
    devices.sort((a,b) => Number(b[2].match(/(\d+) MiB free/)?.[1] || 0) - Number(a[2].match(/(\d+) MiB free/)?.[1] || 0));
    this.device = devices[0][2];
    if(!this.port) {
    const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
    this.port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
    }
    const port = this.port;
    if(this.stopRequested) throw new Error('AI startup cancelled.');
    const child = spawn(binary, ['--model',this.modelPath,'--alias','morsreply','--device',devices[0][1],'--n-gpu-layers','all','--fit','off','--offline','--log-verbosity','4',
      '--ctx-size','8192','--parallel','1','--host','127.0.0.1','--port',String(port)], {windowsHide:true, stdio:['ignore','ignore','pipe']});
    this.diagnostics = '';
    child.stderr.on('data', chunk => {this.diagnostics = (this.diagnostics + chunk.toString()).slice(-16000);});
    this.child = child; this.update();
    let failure; child.on('error', error => {failure = error;});
    child.once('close', () => {this.child = null; this.status = 'Ready'; this.update();});
      const deadline = Date.now() + 180000;
      for(;;) {
        if(failure) throw failure;
        if(!this.child) throw new Error(`The GPU AI server stopped before becoming ready. ${this.diagnostics.slice(-2000)}`);
        const healthy = await fetch(`http://127.0.0.1:${port}/health`, {signal:AbortSignal.timeout(1000)}).then(r => r.ok).catch(() => false);
        if(healthy) break;
        if(Date.now() > deadline) throw new Error('AI startup timed out. Check that enough memory is available.');
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      const file = path.join(this.config, 'morsreply/ai.json');
      const settings = JSON.parse(await readFile(file, 'utf8')); settings.baseUrl = `http://127.0.0.1:${port}/v1`;
      await writeFile(file, JSON.stringify(settings, null, 2)); this.status = 'Running'; this.update();
    } catch(error) {await this.stop(); throw error;}
    finally {this.starting = false; if(!this.child) this.status = this.modelPath ? 'Ready' : 'Choose a GGUF model'; this.update();}
  }
  async stop() {
    this.stopRequested = true;

    if(this.child) {const child = this.child; const closed = once(child, 'close'); child.kill(); await closed;}
  }
}
