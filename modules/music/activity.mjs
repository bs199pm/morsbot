import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

export async function installRadioActivity(page) {
  const bundle=await build({entryPoints:[fileURLToPath(import.meta.resolve('@pulchra/standard-library/call-activity'))],
    bundle:true,write:false,platform:'browser',format:'iife',globalName:'PulchraCentralActivity'});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async()=>{
    const lifetime=new AbortController();
    window.radioDefinition=await window.createCallActivity({signal:lifetime.signal,
      publish:(name,value)=>window.radioActivityConnection?.publish(name,value)??Promise.resolve()});
    window.closeCallActivity=()=>{lifetime.abort();window.radioActivityConnection?.close();};
  });
}
